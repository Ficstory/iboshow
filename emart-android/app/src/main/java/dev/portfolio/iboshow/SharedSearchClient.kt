package dev.portfolio.iboshow

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors

private const val STARTUP_TIMEOUT_MS = 35_000L
private const val SEARCH_TIMEOUT_MS = 15_000L

internal data class SharedSearchRequest(
    val query: String,
    val storeId: String,
    val flyerOnly: Boolean = false,
    val availableOnly: Boolean = false,
    val sort: String = "recommended",
    val limit: Int = 20,
    val offset: Int = 0,
) {
    fun json() = JSONObject().put("q", query).put("store_id", storeId)
        .put("flyer_only", flyerOnly).put("available_only", availableOnly)
        .put("sort", sort).put("limit", limit).put("offset", offset)
}

internal data class SharedSearchResult(
    val ids: List<String>,
    val items: List<JSONObject>,
    val total: Int,
    val nextOffset: Int?,
    val metadata: JSONObject,
)

/** Runs the bundled server search engine on the main thread's isolated WebView. */
internal class SharedSearchClient(private val context: Context) : AutoCloseable {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val waiting = LinkedHashSet<PendingSearch>()
    private var view: WebView? = null
    private var starting = false
    private var ready = false
    private var closed = false
    private var initialization = 0
    private var initializationStartedAt = 0L
    private val diagnosticId = System.identityHashCode(this).toString(16)
    private var phase = "idle"
    private var phaseStartedAt = 0L
    private var loadedChunks = 0
    private var itemsById = emptyMap<String, JSONObject>()
    private val startupTimeout = Runnable {
        if (starting) fail("webview_startup_timeout")
    }

    private data class SearchAsset(
        val script: String,
        val indexChunks: List<String>,
        val itemsById: Map<String, JSONObject>,
    )

    private class PendingSearch(
        val request: SharedSearchRequest,
        val finish: (Result<SharedSearchResult>) -> Unit,
    ) {
        var timeout: Runnable? = null
    }

    fun search(request: SharedSearchRequest, finish: (Result<SharedSearchResult>) -> Unit) {
        check(Looper.myLooper() == Looper.getMainLooper())
        if (closed) {
            finish(Result.failure(unavailable()))
            return
        }
        val pending = PendingSearch(request, finish)
        waiting.add(pending)
        val current = view
        if (ready && current != null) execute(current, pending)
        else if (!starting) initialize()
    }

    private fun initialize() {
        starting = true
        val generation = ++initialization
        initializationStartedAt = SystemClock.elapsedRealtime()
        phase = "assets"
        phaseStartedAt = initializationStartedAt
        loadedChunks = 0
        Log.d("IboshoSearch", "execution=offline client=$diagnosticId generation=$generation phase=assets pending=${waiting.size}")
        main.postDelayed(startupTimeout, STARTUP_TIMEOUT_MS)
        val assets = context.assets
        io.execute {
            val prepared = runCatching {
                val script = assets.open("shared-search.js").bufferedReader(Charsets.UTF_8).use { it.readText() }
                val bytes = assets.open("search-index.json").use { it.readBytes() }
                val items = JSONObject(bytes.toString(Charsets.UTF_8)).getJSONArray("items")
                val byId = (0 until items.length()).associate { position ->
                    val item = items.getJSONObject(position)
                    item.getString("id") to item
                }
                require(byId.size == items.length())
                // Keep each IPC payload bounded while avoiding dozens of extra round trips.
                SearchAsset(script, Base64.encodeToString(bytes, Base64.NO_WRAP).chunked(192_000), byId)
            }
            main.post {
                if (closed || !starting || generation != initialization) return@post
                prepared.fold(onSuccess = { asset ->
                    itemsById = asset.itemsById
                    load(asset.script, asset.indexChunks)
                }, onFailure = { fail("invalid_assets") })
            }
        }
    }

    private fun load(script: String, chunks: List<String>) {
        try {
            enterPhase("create_view")
            val browser = WebView(context)
            view = browser
            browser.settings.apply {
                javaScriptEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                blockNetworkLoads = true
            }
            browser.webViewClient = object : WebViewClient() {
                private var loaded = false

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                    WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), null)

                override fun onPageFinished(view: WebView, url: String?) {
                    if (loaded || view !== this@SharedSearchClient.view || closed) return
                    loaded = true
                    enterPhase("script")
                    evaluate(view, script) { installed ->
                        if (installed != "true") {
                            fail("script_rejected")
                        } else {
                            enterPhase("chunks")
                            loadChunk(view, chunks, 0)
                        }
                    }
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    if (view === this@SharedSearchClient.view) {
                        fail(if (detail.didCrash()) "renderer_crashed" else "renderer_killed")
                    }
                    return true
                }
            }
            enterPhase("html")
            browser.loadDataWithBaseURL(null, "<!doctype html><meta charset=utf-8>", "text/html", "UTF-8", null)
        } catch (_: RuntimeException) {
            fail("webview_load_failed")
        } catch (_: LinkageError) {
            fail("webview_unavailable")
        }
    }

    private fun loadChunk(browser: WebView, chunks: List<String>, offset: Int) {
        if (offset < chunks.size) {
            evaluate(browser, "window.iboshoSearchAppend(${JSONObject.quote(chunks[offset])})") { accepted ->
                if (accepted != "true") {
                    fail("chunk_rejected")
                } else {
                    loadedChunks = offset + 1
                    loadChunk(browser, chunks, offset + 1)
                }
            }
            return
        }
        enterPhase("index")
        evaluate(browser, "window.iboshoSearchInit()") { initialized ->
            if (initialized != "true") {
                fail("index_rejected")
                return@evaluate
            }
            enterPhase("search")
            starting = false
            ready = true
            main.removeCallbacks(startupTimeout)
            val elapsed = SystemClock.elapsedRealtime() - initializationStartedAt
            Log.i("IboshoSearch", "execution=offline webview_init_ms=$elapsed index_chunks=${chunks.size}")
            waiting.toList().forEach { execute(browser, it) }
        }
    }

    private fun execute(browser: WebView, pending: PendingSearch) {
        if (browser !== view || pending !in waiting) return
        val timeout = Runnable {
            if (pending in waiting) fail("webview_search_timeout")
        }
        pending.timeout = timeout
        main.postDelayed(timeout, SEARCH_TIMEOUT_MS)
        // The query is JSON data inside a quoted string, never part of the script's syntax.
        val input = JSONObject.quote(pending.request.json().toString())
            .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
        evaluate(browser, "window.iboshoSearch(JSON.parse($input))") { reply ->
            val result = runCatching { decode(reply, pending.request.storeId) }.fold(
                onSuccess = { Result.success(it) }, onFailure = { Result.failure(unavailable()) },
            )
            complete(pending, result)
        }
    }

    private fun evaluate(browser: WebView, code: String, finish: (String?) -> Unit) {
        try {
            browser.evaluateJavascript(code) { value ->
                if (!closed && browser === view) finish(value)
            }
        } catch (_: RuntimeException) {
            fail("evaluation_failed")
        }
    }

    private fun complete(pending: PendingSearch, result: Result<SharedSearchResult>) {
        if (!waiting.remove(pending)) return
        pending.timeout?.let(main::removeCallbacks)
        pending.finish(result)
    }

    private fun enterPhase(next: String) {
        val now = SystemClock.elapsedRealtime()
        Log.d("IboshoSearch", "execution=offline client=$diagnosticId generation=$initialization " +
            "phase=$phase phase_ms=${now - phaseStartedAt} next=$next chunks=$loadedChunks pending=${waiting.size}")
        phase = next
        phaseStartedAt = now
    }

    private fun fail(reason: String) {
        val now = SystemClock.elapsedRealtime()
        Log.w("IboshoSearch", "execution=offline reason=$reason client=$diagnosticId generation=$initialization " +
            "phase=$phase phase_ms=${now - phaseStartedAt} init_ms=${now - initializationStartedAt} " +
            "chunks=$loadedChunks pending=${waiting.size}")
        main.removeCallbacks(startupTimeout)
        val failed = waiting.toList()
        starting = false
        ready = false
        itemsById = emptyMap()
        val browser = view
        view = null
        browser?.destroy()
        failed.forEach { complete(it, Result.failure(unavailable())) }
    }

    override fun close() {
        check(Looper.myLooper() == Looper.getMainLooper())
        if (closed) return
        closed = true
        main.removeCallbacks(startupTimeout)
        io.shutdownNow()
        waiting.forEach { it.timeout?.let(main::removeCallbacks) }
        waiting.clear()
        itemsById = emptyMap()
        val browser = view
        view = null
        if (browser != null) Log.d("IboshoSearch", "execution=offline client=$diagnosticId generation=$initialization closed phase=$phase")
        browser?.destroy()
    }

    private fun unavailable() = IllegalStateException("오프라인 검색을 시작하지 못했어요. 앱을 다시 실행해 주세요.")

    private fun decode(reply: String?, storeId: String): SharedSearchResult {
        val json = JSONObject(JSONTokener(requireNotNull(reply)).nextValue() as String)
        val array = json.getJSONArray("ids")
        val ids = List(array.length()) { array.getString(it) }
        val items = ids.map { id ->
            val item = itemsById.getValue(id)
            val stores = item.getJSONArray("stores")
            val store = (0 until stores.length()).firstNotNullOf { position ->
                stores.getJSONObject(position).takeIf { it.getString("store_id") == storeId }
            }
            JSONObject(item.toString())
                .put("price", store.get("price"))
                .put("price_observation", store.get("price_observation"))
        }
        return SharedSearchResult(ids, items, json.getInt("total"),
            if (json.isNull("next_offset")) null else json.getInt("next_offset"), json.getJSONObject("search"))
    }
}

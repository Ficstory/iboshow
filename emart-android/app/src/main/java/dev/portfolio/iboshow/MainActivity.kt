package dev.portfolio.iboshow

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.content.Context
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject

/** Offline portfolio flow: shared search engine → product → related products → local memo. */
class MainActivity : Activity() {
    private lateinit var catalog: Catalog
    private lateinit var search: SharedSearchClient
    private lateinit var root: LinearLayout
    private lateinit var body: LinearLayout
    private var store = 0
    private var query = ""
    private var availableOnly = false
    private var flyerOnly = false
    private var sort = 0
    private var screen = "search"
    private var selectedId = ""
    private var generation = 0
    private val memo = linkedMapOf<String, Int>()
    private val ink = Color.rgb(28, 44, 40)
    private val green = Color.rgb(27, 91, 69)
    private val preferences by lazy { getSharedPreferences("offline-memo", MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        catalog = Catalog(this)
        search = SharedSearchClient(this)
        savedInstanceState?.let {
            store = it.getInt("store").coerceIn(catalog.stores.indices)
            query = it.getString("query").orEmpty()
            availableOnly = it.getBoolean("available")
            flyerOnly = it.getBoolean("flyer")
            sort = it.getInt("sort").coerceIn(0, 2)
            screen = it.getString("screen") ?: "search"
            selectedId = it.getString("product").orEmpty()
        }
        runCatching {
            val rows = JSONArray(preferences.getString("items", "[]"))
            (0 until rows.length()).forEach { position ->
                val row = rows.getJSONObject(position)
                val id = row.getString("id")
                val count = row.getInt("quantity")
                if (catalog.product(id) != null && count in 1..99) memo[id] = count
            }
        }.onFailure { memo.clear() }
        when (screen) {
            "memo" -> showMemo()
            "detail" -> catalog.product(selectedId)?.let(::showDetail) ?: showSearch()
            else -> showSearch()
        }
    }

    private fun frame(title: String) {
        generation++
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(16), dp(20), dp(12))
            setBackgroundColor(Color.rgb(247, 248, 242))
            setOnApplyWindowInsetsListener { view, insets ->
                view.setPadding(dp(20), dp(16) + insets.systemWindowInsetTop, dp(20), dp(12) + insets.systemWindowInsetBottom)
                insets
            }
        }
        setContentView(root)
        text(root, "이보쇼  /  OFFLINE PORTFOLIO", 12)
        text(root, title, 28, true)
        text(root, "가상 상품·가격·재고를 사용한 개인 시연판", 13)
        val nav = row(root)
        button(nav, "상품 검색", "nav-search") { showSearch() }
        button(nav, "장보기 메모 (${memo.values.sum()})", "nav-memo") { showMemo() }
        val scroll = ScrollView(this)
        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(body)
    }

    private fun showSearch() {
        screen = "search"
        frame("필요한 상품을 찾아요")
        val storePicker = spinner(body, catalog.stores.map { it.name }, store)
        val input = EditText(this).apply {
            tag = "query"
            hint = "사과, 우유 1L, 시리얼"
            setSingleLine(true)
            setText(query)
            textSize = 18f
            imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH
        }
        body.addView(input, LinearLayout.LayoutParams(-1, dp(58)))
        val options = row(body)
        val available = CheckBox(this).apply { text = "재고 있음"; isChecked = availableOnly; tag = "available" }
        val flyer = CheckBox(this).apply { text = "행사 예제"; isChecked = flyerOnly; tag = "flyer" }
        options.addView(available); options.addView(flyer)
        val order = spinner(body, listOf("추천순", "가격 낮은순", "가격 높은순"), sort)
        val result = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; tag = "results" }
        fun performSearch() {
            query = input.text.toString().take(300)
            input.setText(query)
            store = storePicker.selectedItemPosition
            availableOnly = available.isChecked
            flyerOnly = flyer.isChecked
            sort = order.selectedItemPosition
            (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(input.windowToken, 0)
            val requestGeneration = ++generation
            result.removeAllViews()
            text(result, "저장된 예제 상품을 검색하고 있어요", 15)
            search.search(SharedSearchRequest(query, catalog.stores[store].id, flyerOnly, availableOnly,
                listOf("recommended", "price_asc", "price_desc")[sort])) { response ->
                if (screen != "search" || requestGeneration != generation) return@search
                result.removeAllViews()
                response.fold(onSuccess = { found ->
                    text(result, "결과 ${found.total}개 · ${catalog.stores[store].name}", 16, true).tag = "result-status"
                    if (found.ids.isEmpty()) text(result, "다른 상품명이나 단위로 검색해 보세요.", 15)
                    found.ids.mapNotNull(catalog::product).forEach { product -> productCard(result, product) }
                }, onFailure = {
                    text(result, it.message ?: "검색을 시작하지 못했어요. 다시 검색해 주세요.", 15).tag = "result-status"
                })
            }
        }
        button(body, "검색하기", "search") { performSearch() }
        input.setOnEditorActionListener { _, _, _ -> performSearch(); true }
        text(body, "추천 검색: 사과 · 우유 1L · 시리얼", 13)
        body.addView(result)
        performSearch()
    }

    private fun productCard(parent: LinearLayout, product: Product) {
        val offer = catalog.offer(product.id, catalog.stores[store].id)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(10), dp(14), dp(10))
            background = background(Color.WHITE)
        }
        parent.addView(card, LinearLayout.LayoutParams(-1, -2).apply { setMargins(0, dp(8), 0, dp(4)) })
        text(card, product.category, 12)
        text(card, product.name, 19, true)
        text(card, "${Catalog.money(offer.price)} · 예제 재고 ${offer.quantity}개", 15)
        button(card, "상품 자세히 보기", "product-${product.id}") { showDetail(product) }
    }

    private fun showDetail(product: Product) {
        screen = "detail"
        selectedId = product.id
        frame("상품을 살펴봐요")
        val offer = catalog.offer(product.id, catalog.stores[store].id)
        text(body, "${product.category} / ${product.brand}", 14)
        text(body, product.name, 25, true)
        text(body, "${Catalog.money(offer.price)} · ${product.unit}", 22, true)
        text(body, "${catalog.stores[store].name} · 예제 재고 ${offer.quantity}개", 16)
        text(body, product.summary, 16)
        text(body, "모든 상품 정보는 직접 구성한 가상 데이터입니다. 실제 판매·영양·알레르기 정보를 제공하지 않습니다.", 13)
        val status = text(body, "메모에 ${memo[product.id] ?: 0}개 담겨 있어요", 15)
        status.tag = "memo-status"
        button(body, "장보기 메모에 담기", "add-memo") {
            val old = memo[product.id] ?: 0
            memo[product.id] = (old + 1).coerceAtMost(99)
            persistMemo()
            status.text = "메모에 ${memo[product.id]}개 담았어요"
            root.findViewWithTag<Button>("nav-memo").text = "장보기 메모 (${memo.values.sum()})"
        }
        text(body, "함께 살펴볼 상품", 21, true)
        text(body, "검색 결과와 별도로 구성한 예제 조합입니다. 식품 효능이나 개인 취향을 추론하지 않습니다.", 13)
        catalog.related(product).forEach { productCard(body, it) }
    }

    private fun showMemo() {
        screen = "memo"
        frame("이번 장보기 메모")
        text(body, "이 기기에만 저장돼요 · ${catalog.stores[store].name} 예제 가격 기준", 14)
        if (memo.isEmpty()) text(body, "아직 담은 상품이 없어요. 검색한 상품 상세에서 담아 보세요.", 17)
        var total = 0
        memo.toMap().forEach { (id, quantity) ->
            val product = catalog.product(id) ?: return@forEach
            val price = catalog.offer(id, catalog.stores[store].id).price
            total += price * quantity
            text(body, product.name, 19, true)
            text(body, "$quantity 개 · ${Catalog.money(price * quantity)}", 16).tag = "quantity-$id"
            val controls = row(body)
            button(controls, "−", "minus-$id") {
                if (quantity > 1) memo[id] = quantity - 1 else memo.remove(id)
                persistMemo(); showMemo()
            }
            button(controls, "+", "plus-$id") { memo[id] = (quantity + 1).coerceAtMost(99); persistMemo(); showMemo() }
            button(controls, "삭제", "remove-$id") { memo.remove(id); persistMemo(); showMemo() }
        }
        text(body, "예제 합계 ${Catalog.money(total)}", 23, true).tag = "memo-total"
        text(body, "메모는 구매·주문·재고 확보 기능이 아닙니다.", 13)
    }

    private fun persistMemo() {
        val validated = ShoppingMemoContext.snapshot(memo.mapNotNull { (id, count) -> catalog.product(id)?.let { it to count } })
        val rows = JSONArray()
        validated.forEach { rows.put(JSONObject().put("id", it.productId).put("quantity", it.quantity)) }
        preferences.edit().putString("items", rows.toString()).apply()
    }

    override fun onSaveInstanceState(out: Bundle) {
        out.putInt("store", store); out.putString("query", query)
        out.putBoolean("available", availableOnly); out.putBoolean("flyer", flyerOnly)
        out.putInt("sort", sort); out.putString("screen", screen); out.putString("product", selectedId)
        super.onSaveInstanceState(out)
    }
    @Deprecated("Platform back callback retained for Android 8+ demo")
    override fun onBackPressed() { if (screen != "search") showSearch() else super.onBackPressed() }
    override fun onDestroy() { generation++; search.close(); super.onDestroy() }
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()
    private fun row(parent: LinearLayout) = LinearLayout(this).also { it.orientation = LinearLayout.HORIZONTAL; parent.addView(it) }
    private fun text(parent: LinearLayout, label: String, size: Int, bold: Boolean = false) = TextView(this).also {
        it.text = label; it.textSize = size.toFloat(); it.setTextColor(ink)
        it.setPadding(0, dp(8), 0, dp(8)); if (bold) it.setTypeface(null, Typeface.BOLD)
        parent.addView(it, LinearLayout.LayoutParams(-1, -2))
    }
    private fun button(parent: LinearLayout, label: String, id: String, action: () -> Unit) = Button(this).also {
        it.text = label; it.tag = id; it.isAllCaps = false; it.minHeight = dp(48)
        it.setTextColor(green); it.setOnClickListener { action() }
        parent.addView(it, LinearLayout.LayoutParams(if (parent.orientation == LinearLayout.HORIZONTAL) 0 else -1, -2,
            if (parent.orientation == LinearLayout.HORIZONTAL) 1f else 0f))
    }
    private fun spinner(parent: LinearLayout, labels: List<String>, selected: Int) = Spinner(this).also {
        it.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, labels)
        it.setSelection(selected); parent.addView(it, LinearLayout.LayoutParams(-1, dp(52)))
    }
    private fun background(color: Int) = GradientDrawable().apply { setColor(color); cornerRadius = dp(16).toFloat() }
}

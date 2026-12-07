package dev.portfolio.iboshow

/** Guards catalog UI independently of the Live socket's connection generation. */
internal class SearchTurnGate {
    private var lastRequest = 0L
    private var pendingRequest: Long? = null
    private var voiceCanSupersede = false
    private var currentTurn: Long? = null
    private var catalogSearch = false
    private var cameraSuppressed = false
    private var cameraTurn: Long? = null

    fun submitTyped(): Long = (++lastRequest).also {
        pendingRequest = it
        voiceCanSupersede = false
    }

    fun cancelTyped(requestId: Long) {
        if (pendingRequest == requestId) {
            pendingRequest = null
            voiceCanSupersede = false
        }
    }

    fun allowVoiceTakeover(enabled: Boolean) {
        voiceCanSupersede = enabled && pendingRequest != null
    }

    fun start(turnId: Long, requestId: Long?, search: Boolean): Boolean {
        val voiceTakeover = requestId == null && voiceCanSupersede
        if (turnId <= (currentTurn ?: 0L) || (requestId != pendingRequest && !voiceTakeover)) return false
        pendingRequest = null
        voiceCanSupersede = false
        currentTurn = turnId
        catalogSearch = search
        if (search) cameraSuppressed = true
        return true
    }

    fun acceptsCatalog(turnId: Long?, searchResult: Boolean): Boolean {
        if (!acceptsMedia(turnId)) return false
        if (searchResult && turnId != null && turnId == cameraTurn) return false
        if (catalogSearch && (turnId == null || !searchResult)) return false
        if (searchResult) {
            catalogSearch = turnId != null
            cameraSuppressed = true
        }
        return true
    }

    fun acceptsMedia(turnId: Long?) = pendingRequest == null && (turnId == null || turnId == currentTurn)

    fun acceptsCameraResult() = pendingRequest == null && !cameraSuppressed

    fun enableCamera() {
        cameraTurn = currentTurn
        cameraSuppressed = false
        catalogSearch = false
    }

    fun resetConnection() {
        pendingRequest = null
        voiceCanSupersede = false
        currentTurn = null
        cameraTurn = null
        catalogSearch = false
        cameraSuppressed = false
    }
}

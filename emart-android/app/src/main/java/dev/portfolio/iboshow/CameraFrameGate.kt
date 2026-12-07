package dev.portfolio.iboshow

/** One fresh frame at a time; no queued snapshots or stale automatic navigation. */
internal class CameraFrameGate {
    private companion object { const val RESULT_WINDOW_MS = 12000L }
    var inFlight = 0
        private set
    private var count = 0
    private var maxFrames: Int? = 40
    private var sentAt = 0L
    private var nextAt = 0L
    private var stopped = false
    fun canSend(now: Long) = !stopped && inFlight == 0 && (maxFrames == null || count < maxFrames!!) && now >= nextAt
    fun begin(now: Long): Int {
        check(canSend(now))
        inFlight = ++count
        sentAt = now
        nextAt = now + 1500
        return inFlight
    }
    // The server's 10s deadline starts on receipt. Keep 2s for network transit
    // within the existing client watchdog; observation freshness stays server-side.
    fun isFresh(id: Int, now: Long) = !stopped && id > 0 && id == inFlight && now - sentAt in 0L..RESULT_WINDOW_MS
    fun complete(id: Int): Boolean {
        if (stopped || id <= 0 || id != inFlight) return false
        inFlight = 0
        return true
    }
    fun timedOut(now: Long) = inFlight > 0 && now - sentAt > RESULT_WINDOW_MS
    fun continuous(enabled: Boolean) { maxFrames = if (enabled) null else 40 }
    fun abandonInFlight() { inFlight = 0 }
    // A resumed app WebSocket has a fresh server-side camera pipeline. The old
    // socket generation already excludes late callbacks, so numbering restarts.
    fun restartTransport() { inFlight = 0; count = 0; sentAt = 0L; nextAt = 0L }
    fun stop() { stopped = true; inFlight = 0 }
}

package dev.portfolio.iboshow

/** Retry transient observation failures without reopening the device or losing the conversation. */
internal class CameraRecoveryPolicy {
    private var attempts=0
    var pending=false; private set
    fun failed():Long? {
        if(pending || attempts>=3)return null
        pending=true
        return 2000L shl attempts++
    }
    fun resumed(){pending=false}
    fun reset(){attempts=0;pending=false}
}

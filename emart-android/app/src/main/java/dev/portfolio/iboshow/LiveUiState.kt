package dev.portfolio.iboshow

/** Provider completion and local playback are separate clocks. No timer invents a turn. */
internal class LiveUiState {
    enum class Session { IDLE, CONNECTING, RECONNECTING, ACTIVE, ENDED, ERROR }
    enum class Phase { IDLE, CONNECTING, RECONNECTING, LISTENING, PROCESSING, RESPONDING, READY, SCANNING, PAUSED, ENDED, ERROR }
    var session=Session.IDLE; private set
    var microphone=false
    var camera=false
    var cameraPaused=false
    var userSpeaking=false; private set
    var playback=false; private set
    private var awaiting=false
    private var responding=false
    private var turnDone=false
    private var toolActive=false
    var endReason="stopped"; private set
    val phase:Phase get()=when(session){
        Session.IDLE->Phase.IDLE
        Session.CONNECTING->Phase.CONNECTING
        Session.RECONNECTING->Phase.RECONNECTING
        Session.ENDED->Phase.ENDED
        Session.ERROR->Phase.ERROR
        Session.ACTIVE->when {
            userSpeaking && microphone->Phase.LISTENING
            playback || responding->Phase.RESPONDING
            awaiting || toolActive->Phase.PROCESSING
            microphone->Phase.LISTENING
            camera && !cameraPaused->Phase.SCANNING
            cameraPaused->Phase.PAUSED
            else->Phase.READY
        }
    }
    fun connecting(){resetTurn();session=Session.CONNECTING}
    fun reconnecting(){resetTurn();session=Session.RECONNECTING}
    fun ready(){resetTurn();session=Session.ACTIVE}
    fun submitted(){userSpeaking=false;awaiting=true;responding=false;turnDone=false;toolActive=false}
    fun speechStart(){userSpeaking=true;awaiting=false;responding=false;turnDone=false;toolActive=false}
    fun speechEnd(){userSpeaking=false;awaiting=true}
    fun responseStarted(){userSpeaking=false;awaiting=false;responding=true;turnDone=false}
    fun playing(active:Boolean){playback=active;if(active)responding=true;settle()}
    fun tool(active:Boolean){toolActive=active}
    fun interrupted(){playback=false;responding=false;turnDone=false;toolActive=false;awaiting=!userSpeaking}
    fun turnComplete(inProgress:Boolean=false){
        if(inProgress){awaiting=true;return}
        if(userSpeaking)return // Completion of an interrupted answer must not end new speech.
        turnDone=true;awaiting=false;toolActive=false;settle()
    }
    fun waiting(){if(!playback && !responding){awaiting=false;toolActive=false}}
    fun microphoneOff(){microphone=false;if(userSpeaking)speechEnd()}
    fun ended(reason:String){resetTurn();microphone=false;camera=false;cameraPaused=false;endReason=reason;session=if(reason=="error" || reason=="usage_limit")Session.ERROR else Session.ENDED}
    private fun settle(){if(turnDone && !playback)responding=false}
    private fun resetTurn(){userSpeaking=false;playback=false;awaiting=false;responding=false;turnDone=false;toolActive=false}
}

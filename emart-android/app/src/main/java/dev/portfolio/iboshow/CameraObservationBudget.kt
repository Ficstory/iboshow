package dev.portfolio.iboshow

/** Client fallback for older servers. Scene similarity limits spending, never grants identity. */
internal class CameraObservationBudget {
    private var attempts=0
    private var kind:String?=null
    private var consecutive=0
    private var initialScene:IntArray?=null
    private var candidates:List<List<String>>?=null

    fun reset(){attempts=0;clearStreak()}

    fun accept(status:String,reason:String,candidateSignature:List<List<String>>,scene:IntArray?):String? {
        if(status=="matched"){reset();return null}
        attempts++
        if(CameraSceneGate.isBudgetPause(reason))return reason
        var pause:String?=null
        when(status){
            "no_match"->{
                // Compare every observation to the first view, not its drifting predecessor.
                // Missing/local changes are insufficient evidence for a three-view repeat.
                if(scene==null || scene.isEmpty())clearStreak()
                else {
                    val baseline=initialScene
                    if(kind==status && baseline!=null && CameraSceneGate.distance(baseline,scene)<12.0)consecutive++
                    else {clearStreak();kind=status;initialScene=scene.copyOf();consecutive=1}
                    if(consecutive>=3)pause="repeat_no_match"
                }
            }
            "needs_confirmation"->{
                if(candidateSignature.isEmpty())clearStreak()
                else {
                    // Order may change between searches; package fields and distinct sizes remain intact.
                    val signature=candidateSignature.map {it.toList()}.sortedBy {it.joinToString("\u0000")}
                    if(kind==status && candidates==signature)consecutive++
                    else {clearStreak();kind=status;candidates=signature;consecutive=1}
                    if(consecutive>=2)pause="confirm_package"
                }
            }
            "unreadable","ambiguous"->{
                if(kind=="retry_view")consecutive++
                else {clearStreak();kind="retry_view";consecutive=1}
                if(consecutive>=3)pause="retry_view"
            }
            else->clearStreak()
        }
        // Permit one corroborating frame when an exact candidate first arrives at the limit.
        if(pause==null && attempts>=8 && !(status=="candidate" && attempts==8))pause="retry_view"
        return pause
    }

    private fun clearStreak(){kind=null;consecutive=0;initialScene=null;candidates=null}
}

package dev.portfolio.iboshow

import kotlin.math.abs

/** Local-only scene-change hint. It can resume observation, never identify a product. */
internal class CameraSceneGate {
    var waiting=false; private set
    private var baseline:IntArray?=null
    private var changed:IntArray?=null
    private var stable=0
    private var nextSample=0L
    private val resumptions=ArrayDeque<Long>()

    fun reset(){waiting=false;baseline=null;changed=null;stable=0;nextSample=0L}
    fun suspend(scene:IntArray?,now:Long){
        reset();waiting=true;baseline=scene?.copyOf();nextSample=now+1500L
    }
    fun canSample(now:Long)=waiting && now>=nextSample
    fun observe(scene:IntArray,now:Long):Boolean {
        if(!canSample(now) || scene.isEmpty())return false
        nextSample=now+750L
        val original=baseline
        if(original==null){baseline=scene.copyOf();return false}
        if(distance(original,scene)<28.0){changed=null;stable=0;return false}
        val previous=changed
        stable=if(previous!=null && distance(previous,scene)<12.0)stable+1 else 1
        changed=scene.copyOf()
        if(stable<3)return false
        while(resumptions.isNotEmpty() && now-resumptions.first()>=60000L)resumptions.removeFirst()
        // Motion, glare and similar packaging are imperfect signals. Bound false resumes.
        if(resumptions.size>=2)return false
        resumptions.addLast(now);reset();return true
    }

    companion object {
        fun isBudgetPause(reason:String)=reason in setOf("repeat_no_match","confirm_package","retry_view")
        fun message(reason:String)=when(reason){
            "repeat_no_match"->"등록 상품에서 찾지 못했어요. 상품 포장의 바코드를 보여 주세요."
            "confirm_package"->RecognitionPresentation.message(reason)
            else->"상품 글자가 잘 보이도록 각도나 거리를 바꿔 주세요. 다시 확인을 눌러도 돼요."
        }
        // Ignore uniform exposure shifts; retain spatial and colour changes.
        internal fun distance(a:IntArray,b:IntArray):Double {
            if(a.size!=b.size || a.isEmpty())return 255.0
            var shift=0.0
            for(i in a.indices)for(s in intArrayOf(0,8,16))shift+=((b[i] shr s) and 255)-((a[i] shr s) and 255)
            shift/=a.size*3
            var difference=0.0
            for(i in a.indices)for(s in intArrayOf(0,8,16))difference+=abs(((b[i] shr s) and 255)-((a[i] shr s) and 255)-shift)
            return difference/(a.size*3)
        }
    }
}

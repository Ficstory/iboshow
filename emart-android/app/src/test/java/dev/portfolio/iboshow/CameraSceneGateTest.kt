package dev.portfolio.iboshow

import org.junit.Assert.*
import org.junit.Test

class CameraSceneGateTest {
    private val original=IntArray(144){if(it%2==0)0x303030 else 0x909090}
    private val other=IntArray(144){if(it%2==0)0x902030 else 0x2080b0}
    @Test fun unchangedAndExposureShiftNeverResume(){
        val gate=CameraSceneGate();gate.suspend(original,0)
        for(t in 1500L..15000L step 750L)assertFalse(gate.observe(original,t))
        val brighter=original.map {it+0x202020}.toIntArray()
        for(t in 16000L..22000L step 750L)assertFalse(gate.observe(brighter,t))
        assertTrue(gate.waiting)
    }
    @Test fun changedSceneMustStayStableBeforeResume(){
        val gate=CameraSceneGate();gate.suspend(original,0)
        assertFalse(gate.observe(other,1000));assertFalse(gate.observe(other,1500))
        assertFalse(gate.observe(original,2250));assertFalse(gate.observe(other,3000))
        assertFalse(gate.observe(other,3750));assertTrue(gate.observe(other,4500))
        assertFalse(gate.waiting);assertFalse(gate.observe(other,6000))
    }
    @Test fun resumesAreBoundedAcrossSuspensions(){
        val gate=CameraSceneGate()
        for(start in listOf(0L,10000L)){
            gate.suspend(original,start)
            assertFalse(gate.observe(other,start+1500));assertFalse(gate.observe(other,start+2250))
            assertTrue(gate.observe(other,start+3000))
        }
        gate.suspend(original,20000)
        for(t in 21500L..26000L step 750L)assertFalse(gate.observe(other,t))
        assertTrue(gate.waiting)
        assertTrue(gate.observe(other,64000))
    }
    @Test fun noBaselineDoesNotResumeImmediatelyAndResetDisarms(){
        val gate=CameraSceneGate();gate.suspend(null,0)
        assertFalse(gate.observe(other,1500));assertFalse(gate.observe(other,2250))
        gate.reset();assertFalse(gate.waiting);assertFalse(gate.observe(original,3000))
    }
}

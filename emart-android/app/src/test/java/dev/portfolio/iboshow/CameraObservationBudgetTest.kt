package dev.portfolio.iboshow

import org.junit.Assert.*
import org.junit.Test

class CameraObservationBudgetTest {
    private val scene=IntArray(144){if(it%2==0)0x303030 else 0x909090}
    private val other=IntArray(144){if(it%2==0)0x902030 else 0x2080b0}
    private val small=listOf("id-66","오리지널","66g")
    private val large=listOf("id-137","오리지널","137g")
    private fun CameraObservationBudget.result(status:String="no_match",view:IntArray?=scene,signature:List<List<String>> = emptyList(),reason:String="")=
        accept(status,reason,signature,view)

    @Test fun threeSimilarNoMatchesPauseWithoutConfirmingAnything(){
        val budget=CameraObservationBudget()
        assertNull(budget.result());assertNull(budget.result(view=scene.copyOf()))
        assertEquals("repeat_no_match",budget.result())
    }
    @Test fun changedOrMissingSceneBreaksNoMatchStreak(){
        val budget=CameraObservationBudget()
        assertNull(budget.result());assertNull(budget.result());assertNull(budget.result(view=other))
        assertNull(budget.result(view=null));assertNull(budget.result());assertNull(budget.result())
        assertEquals("repeat_no_match",budget.result())
    }
    @Test fun gradualChangesCompareToInitialView(){
        val budget=CameraObservationBudget()
        fun shifted(delta:Int)=IntArray(144){scene[it]+if(it%2==0)delta*0x010101 else -delta*0x010101}
        assertNull(budget.result());assertNull(budget.result(view=shifted(8)))
        // Each step differs by 8, but total drift from the first view is 16.
        assertNull(budget.result(view=shifted(16)))
    }
    @Test fun reorderedCandidatesPauseButSizeAndFlavorChangesDoNotMerge(){
        val budget=CameraObservationBudget()
        assertNull(budget.result("needs_confirmation",signature=listOf(small,large)))
        assertEquals("confirm_package",budget.result("needs_confirmation",signature=listOf(large,small)))
        budget.reset()
        assertNull(budget.result("needs_confirmation",signature=listOf(small)))
        assertNull(budget.result("needs_confirmation",signature=listOf(large)))
        assertNull(budget.result("needs_confirmation",signature=listOf(listOf("id-hot","매운맛","137g"))))
        assertNull(budget.result("needs_confirmation",signature=emptyList()))
    }
    @Test fun unreadableAndAmbiguousShareThreeAttemptLimit(){
        val budget=CameraObservationBudget()
        assertNull(budget.result("unreadable"));assertNull(budget.result("ambiguous"))
        assertEquals("retry_view",budget.result("unreadable"))
    }
    @Test fun alternatingStatesAndUnsupportedReasonsCannotEscapeBurstLimit(){
        val budget=CameraObservationBudget()
        repeat(7){assertNull(budget.result(if(it%2==0)"no_match"else"needs_confirmation",view=null,reason="old_server_reason"))}
        assertEquals("retry_view",budget.result("no_match",view=null))
    }
    @Test fun boundaryCandidateGetsOneMoreFrameForMatchedButCannotRepeatForever(){
        for(matched in listOf(true,false)){
            val budget=CameraObservationBudget()
            repeat(7){assertNull(budget.result("no_match",view=null))}
            assertNull(budget.result("candidate"))
            assertEquals(if(matched)null else "retry_view",budget.result(if(matched)"matched"else"candidate"))
            if(matched){assertNull(budget.result());assertNull(budget.result())}
        }
    }
    @Test fun explicitResetAndMatchedClearBothStreakAndBurst(){
        val budget=CameraObservationBudget()
        assertNull(budget.result());assertNull(budget.result());budget.reset()
        assertNull(budget.result());assertNull(budget.result());assertNull(budget.result("matched"))
        assertNull(budget.result());assertNull(budget.result());assertEquals("repeat_no_match",budget.result())
    }
    @Test fun nativeBudgetReasonsArePreservedAndMatchedWins(){
        for(reason in listOf("repeat_no_match","confirm_package","retry_view")){
            val budget=CameraObservationBudget()
            assertEquals(reason,budget.result("no_match",view=null,reason=reason))
            assertNull(budget.result("matched",reason=reason))
        }
    }
}

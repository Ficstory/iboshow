package dev.portfolio.iboshow

import org.junit.Assert.*
import org.junit.Test

class CameraFrameGateTest {
    @Test fun newTransportRestartsFrameIdsWhileProviderReconnectOnlyAbandons() {
        val gate=CameraFrameGate();gate.continuous(true)
        assertEquals(1,gate.begin(0));gate.abandonInFlight()
        assertEquals(2,gate.begin(1500));gate.restartTransport()
        assertEquals(1,gate.begin(1600))
    }
    @Test fun onlyOneFrameUntilMatchingCompletion() {
        val gate = CameraFrameGate()
        assertEquals(1, gate.begin(100))
        assertFalse(gate.canSend(2000))
        assertFalse(gate.complete(2))
        assertTrue(gate.complete(1))
        assertFalse(gate.canSend(1599))
        assertTrue(gate.canSend(1600))
        assertEquals(2, gate.begin(1600))
    }
    @Test fun staleAndPreviousFrameCannotNavigate() {
        val gate = CameraFrameGate()
        gate.begin(100)
        assertFalse(gate.isFresh(0, 100))
        assertFalse(gate.isFresh(1, 99))
        assertTrue(gate.isFresh(1, 8100))
        assertTrue(gate.isFresh(1, 8101))
        assertTrue(gate.isFresh(1, 10101))
        assertFalse(gate.isFresh(1, 12101))
        assertTrue(gate.timedOut(12101))
        gate.complete(1); gate.begin(13000)
        assertFalse(gate.isFresh(1, 13001))
        assertTrue(gate.isFresh(2, 13001))
    }
    @Test fun stopInvalidatesEveryPendingResult() {
        val gate = CameraFrameGate(); gate.begin(0); gate.stop()
        assertFalse(gate.isFresh(1, 10)); assertFalse(gate.complete(1)); assertFalse(gate.canSend(10000))
        assertFalse(gate.isFresh(1, 12000))
    }
    @Test fun serverProcessingPlusNetworkTransitFitsTheExistingTwelveSecondWatchdog() {
        val gate = CameraFrameGate(); val id = gate.begin(100)
        val elapsed = 9900L + 200L // 9.9s server processing plus 200ms round trip.
        assertEquals(10100L, elapsed)
        assertTrue(gate.isFresh(id, 100 + elapsed)); assertFalse(gate.timedOut(100 + elapsed))
        for (age in 8001L..11999L) assertTrue("elapsed=$age", gate.isFresh(id, 100 + age))
        assertTrue(gate.isFresh(id, 12100)); assertFalse(gate.timedOut(12100))
        assertFalse(gate.isFresh(id, 12101)); assertTrue(gate.timedOut(12101))
        assertFalse(gate.isFresh(id + 1, 12100))
        assertFalse(gate.isFresh(0, 12100))
        assertFalse(gate.canSend(12100))
        assertTrue(gate.complete(id))
        assertFalse(gate.isFresh(id, 12100)); assertFalse(gate.timedOut(12101))
    }
    @Test fun frameCountIsBoundedEvenWithInstantReplies() {
        val gate = CameraFrameGate()
        repeat(40) { i -> assertEquals(i + 1, gate.begin(i * 1500L)); assertTrue(gate.complete(i + 1)) }
        assertFalse(gate.canSend(60000))
    }
    @Test fun continuousKeepsSendingWellPastFortyFramesWithoutAcceptingOldResults() {
        val gate=CameraFrameGate();gate.continuous(true)
        repeat(1000) {i ->
            assertEquals(i+1,gate.begin(i*1500L))
            assertFalse(gate.isFresh(i,i*1500L))
            assertTrue(gate.complete(i+1))
        }
        assertTrue(gate.canSend(1500000))
    }
    @Test fun reconnectAbandonsFrameButDoesNotReuseItsIdentity() {
        val gate=CameraFrameGate();gate.continuous(true)
        val old=gate.begin(0);gate.abandonInFlight()
        assertFalse(gate.isFresh(old,100));assertFalse(gate.complete(old))
        val next=gate.begin(1500)
        assertEquals(old+1,next)
        assertFalse(gate.complete(old));assertTrue(gate.isFresh(next,1500))
    }
}

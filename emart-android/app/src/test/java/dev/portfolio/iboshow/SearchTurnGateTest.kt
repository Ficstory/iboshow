package dev.portfolio.iboshow

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SearchTurnGateTest {
    @Test fun onlyLatestTypedRequestCanOpenItsTurn() {
        val gate = SearchTurnGate()
        assertTrue(gate.start(1, null, false))
        val first = gate.submitTyped()
        val second = gate.submitTyped()
        assertFalse(gate.acceptsMedia(1))
        assertFalse(gate.acceptsMedia(null))
        assertFalse(gate.acceptsCatalog(1, false))
        assertFalse(gate.acceptsCatalog(null, true))
        assertFalse(gate.start(2, first, true))
        assertFalse(gate.start(3, null, false))
        assertTrue(gate.start(4, second, true))
        assertFalse(gate.acceptsMedia(1))
        assertTrue(gate.acceptsMedia(4))
        assertFalse(gate.acceptsCatalog(1, true))
        assertFalse(gate.acceptsCatalog(4, false))
        assertTrue(gate.acceptsCatalog(4, true))
        assertFalse(gate.start(4, null, false))
    }

    @Test fun aNewVoiceTurnReplacesAnUnacknowledgedTypedRequest() {
        val gate = SearchTurnGate()
        assertTrue(gate.start(1, null, false))
        val pending = gate.submitTyped()
        assertFalse(gate.acceptsMedia(1))
        assertFalse(gate.start(2, null, false))
        gate.allowVoiceTakeover(true)
        assertTrue(gate.start(2, null, false))
        assertTrue(gate.acceptsMedia(2))
        assertFalse(gate.acceptsMedia(1))
        assertFalse(gate.start(3, pending, true))
        assertTrue(gate.acceptsCatalog(2, true))
    }

    @Test fun finalizedVoiceSearchSuppressesCameraUntilCustomerReenablesIt() {
        val gate = SearchTurnGate()
        assertTrue(gate.start(1, null, false))
        assertTrue(gate.acceptsCameraResult())
        assertTrue(gate.acceptsCatalog(1, true))
        assertFalse(gate.acceptsCameraResult())
        assertTrue(gate.start(2, null, false))
        assertFalse(gate.acceptsCameraResult())
        assertFalse(gate.acceptsCatalog(1, true))
        assertTrue(gate.acceptsCatalog(2, false))
        gate.enableCamera()
        assertTrue(gate.acceptsCameraResult())
        assertFalse(gate.acceptsCatalog(2, true))
        assertTrue(gate.start(3, null, false))
        assertTrue(gate.acceptsCatalog(3, true))
    }

    @Test fun failedSubmissionAndNewConnectionLeaveCatalogUsable() {
        val gate = SearchTurnGate()
        assertTrue(gate.start(4, null, false))
        gate.cancelTyped(gate.submitTyped())
        assertTrue(gate.acceptsCatalog(4, false))
        val expired = gate.submitTyped()
        gate.resetConnection()
        assertFalse(gate.start(5, expired, true))
        assertTrue(gate.acceptsCatalog(null, false))
        assertTrue(gate.start(1, null, true))
        assertTrue(gate.acceptsCatalog(1, true))
    }
}

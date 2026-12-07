package dev.portfolio.iboshow

import org.junit.Assert.*
import org.junit.Test

class LiveUiStateTest {
    @Test fun providerCompletionWaitsForSpeakerDrain(){
        val s=LiveUiState();s.ready();s.microphone=true;s.submitted();s.responseStarted();s.playing(true);s.turnComplete()
        assertEquals(LiveUiState.Phase.RESPONDING,s.phase)
        s.playing(false);assertEquals(LiveUiState.Phase.LISTENING,s.phase)
    }
    @Test fun speakerDrainBeforeProviderCompletionDoesNotShowReady(){
        val s=LiveUiState();s.ready();s.responseStarted();s.playing(true);s.playing(false)
        assertEquals(LiveUiState.Phase.RESPONDING,s.phase)
        s.turnComplete();assertEquals(LiveUiState.Phase.READY,s.phase)
    }
    @Test fun mutingMicrophoneDoesNotFinishAnswerOrStopPlayback(){
        val s=LiveUiState();s.ready();s.microphone=true;s.responseStarted();s.playing(true);s.microphoneOff()
        assertTrue(s.playback);assertEquals(LiveUiState.Phase.RESPONDING,s.phase)
    }
    @Test fun interruptedAnswerCannotCompleteNewSpeech(){
        val s=LiveUiState();s.ready();s.microphone=true;s.responseStarted();s.playing(true);s.speechStart();s.interrupted();s.turnComplete()
        assertEquals(LiveUiState.Phase.LISTENING,s.phase);assertFalse(s.playback)
        s.speechEnd();assertEquals(LiveUiState.Phase.PROCESSING,s.phase)
    }
    @Test fun toolFinishIsNotAnswerFinish(){
        val s=LiveUiState();s.ready();s.submitted();s.tool(true);s.tool(false)
        assertEquals(LiveUiState.Phase.PROCESSING,s.phase)
    }
    @Test fun textOnlyAnswerAndExtendedTurn(){
        val s=LiveUiState();s.ready();s.submitted();s.responseStarted();s.turnComplete(true)
        assertEquals(LiveUiState.Phase.RESPONDING,s.phase)
        s.turnComplete();assertEquals(LiveUiState.Phase.READY,s.phase)
    }
    @Test fun endReasonsStayDistinctAndClearSensors(){
        val s=LiveUiState();s.ready();s.microphone=true;s.camera=true;s.playing(true);s.ended("time_limit")
        assertEquals(LiveUiState.Phase.ENDED,s.phase);assertEquals("time_limit",s.endReason);assertFalse(s.playback);assertFalse(s.microphone);assertFalse(s.camera)
        s.connecting();assertEquals(LiveUiState.Phase.CONNECTING,s.phase)
        s.ended("error");assertEquals(LiveUiState.Phase.ERROR,s.phase)
    }
    @Test fun reconnectShowsPausedConnectionAndPreservesCameraIntent() {
        val s=LiveUiState();s.ready();s.camera=true;s.cameraPaused=true;s.microphone=true;s.responseStarted();s.playing(true)
        s.reconnecting()
        assertEquals(LiveUiState.Session.RECONNECTING,s.session)
        assertEquals(LiveUiState.Phase.RECONNECTING,s.phase)
        assertTrue(s.camera);assertTrue(s.cameraPaused);assertFalse(s.playback)
        s.microphone=false;s.ready()
        assertEquals(LiveUiState.Phase.PAUSED,s.phase)
        assertFalse(s.microphone)
    }
}

package dev.portfolio.iboshow

import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.widget.EditText
import android.widget.TextView
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test

/** Runs against real Android WebView and persistent app storage; no backend or account needed. */
class OfflineFlowTest {
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private fun awaitView(activity: MainActivity, tag: String): View {
        val deadline = SystemClock.elapsedRealtime() + 40000
        while (SystemClock.elapsedRealtime() < deadline) {
            var found: View? = null
            instrumentation.runOnMainSync { found = activity.window.decorView.findViewWithTag(tag) }
            if (found != null) return found!!
            SystemClock.sleep(100)
        }
        throw AssertionError("View not found: $tag")
    }
    private fun click(activity: MainActivity, tag: String) {
        val view = awaitView(activity, tag)
        instrumentation.runOnMainSync { assertTrue(view.performClick()) }
        instrumentation.waitForIdleSync()
    }
    @Test fun searchDetailRelatedMemoAndPersistence() {
        val context = instrumentation.targetContext
        context.getSharedPreferences("offline-memo", 0).edit().clear().commit()
        fun launch() = instrumentation.startActivitySync(Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
        var activity = launch()
        try {
            awaitView(activity, "product-sample-milk")
            instrumentation.runOnMainSync {
                activity.window.decorView.findViewWithTag<EditText>("query").setText("우유 1L")
            }
            click(activity, "search")
            click(activity, "product-sample-milk")
            awaitView(activity, "product-sample-cereal") // Curated related product navigates to its own detail.
            click(activity, "product-sample-cereal")
            click(activity, "add-memo")
            click(activity, "nav-memo")
            assertTrue((awaitView(activity, "quantity-sample-cereal") as TextView).text.contains("1 개"))
            click(activity, "plus-sample-cereal")
            assertTrue((awaitView(activity, "quantity-sample-cereal") as TextView).text.contains("2 개"))
            instrumentation.runOnMainSync { activity.finish() }
            instrumentation.waitForIdleSync()
            activity = launch()
            click(activity, "nav-memo")
            assertTrue((awaitView(activity, "quantity-sample-cereal") as TextView).text.contains("2 개"))
            click(activity, "remove-sample-cereal")
            assertTrue((awaitView(activity, "memo-total") as TextView).text.contains("0원"))
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
        }
    }
}

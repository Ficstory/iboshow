package dev.portfolio.iboshow

import org.junit.Assert.*
import org.junit.Test

class ShoppingMemoTest {
    private fun product(id: String, name: String = "예제 두부", brand: String = "예제키친", unit: String = "800g") =
        Product(id, name, brand, "식품", unit, "가상 상품", emptyList())

    @Test fun memoSnapshotExcludesRemovedAndInvalidRowsAndBoundsQuantities() {
        val rows = ShoppingMemoContext.snapshot(listOf(product("tofu") to 2, product("tofu") to 1,
            product("removed") to 0, product("invalid/id") to 1, product("large") to 200))
        assertEquals(listOf(ShoppingMemoItem("tofu", 2), ShoppingMemoItem("large", 99)), rows)
        assertEquals(50, ShoppingMemoContext.snapshot((1..60).map { product("sku-$it") to 1 }).size)
    }

    @Test fun searchNormalizesUnicodeAndReturnsAtMostFiveDistinctMatches() {
        val tofu = product("tofu")
        assertEquals(listOf(tofu), ShoppingMemoSearch.suggestions("  예제키친 두부 ８００Ｇ ", listOf(tofu)))
        assertTrue(ShoppingMemoSearch.suggestions(" ", listOf(tofu)).isEmpty())
        assertEquals(5, ShoppingMemoSearch.suggestions("두부", (1..7).map { product("sku-$it") } + tofu + tofu).size)
    }

    @Test fun recoveryStopsAfterThreeAttemptsUntilReset() {
        val recovery = CameraRecoveryPolicy()
        assertEquals(2000L, recovery.failed()); assertNull(recovery.failed())
        recovery.resumed(); assertEquals(4000L, recovery.failed())
        recovery.resumed(); assertEquals(8000L, recovery.failed())
        recovery.resumed(); assertNull(recovery.failed())
        recovery.reset(); assertEquals(2000L, recovery.failed())
    }
}

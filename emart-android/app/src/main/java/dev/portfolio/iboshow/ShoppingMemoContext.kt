package dev.portfolio.iboshow

internal data class ShoppingMemoItem(val productId:String,val quantity:Int) {
    init {require(productId.matches(Regex("[A-Za-z0-9_-]{1,80}")) && quantity in 1..99)}
}

/** Send identifiers and quantities only; the server resolves product facts itself. */
internal object ShoppingMemoContext {
    fun snapshot(items:List<Pair<Product,Int>>):List<ShoppingMemoItem> = items
        .filter {it.second>0 && it.first.id.matches(Regex("[A-Za-z0-9_-]{1,80}"))}
        .distinctBy {it.first.id}.take(50).map {ShoppingMemoItem(it.first.id,it.second.coerceAtMost(99))}
}

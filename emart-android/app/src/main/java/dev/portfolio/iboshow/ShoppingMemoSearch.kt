package dev.portfolio.iboshow

import java.text.Normalizer
import java.util.Locale

internal object ShoppingMemoSearch {
    private val whitespace = Regex("\\s+")
    private fun normalized(value: String) =
        Normalizer.normalize(value, Normalizer.Form.NFKC).lowercase(Locale.ROOT)

    fun suggestions(query: String, products: List<Product>): List<Product> {
        val words = normalized(query).split(whitespace).filter { it.isNotEmpty() }
        if (words.isEmpty()) return emptyList()
        val joined = words.joinToString("")
        return products.distinctBy { it.id }.mapNotNull { product ->
            val name = normalized(product.name).replace(whitespace, "")
            val searchable = normalized("${product.brand} ${product.name} ${product.unit}").replace(whitespace, "")
            val rank = when {
                name == joined -> 0
                name.startsWith(joined) -> 1
                joined in name -> 2
                joined in searchable || words.all { it in searchable } -> 3
                else -> return@mapNotNull null
            }
            rank to product
        }.sortedBy { it.first }.take(5).map { it.second }
    }
}

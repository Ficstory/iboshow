package dev.portfolio.iboshow

import android.content.Context
import org.json.JSONObject
import java.text.NumberFormat
import java.util.Locale

/** Public demonstration data only. There are no real products, reviews, or store observations. */
data class Product(val id: String, val name: String, val brand: String, val category: String,
    val unit: String, val summary: String, val relatedIds: List<String>)

internal data class DemoStore(val id: String, val name: String)
internal data class DemoOffer(val price: Int, val quantity: Int)

internal class Catalog(context: Context) {
    private val data = JSONObject(context.assets.open("search-index.json").bufferedReader().use { it.readText() })
    private val rows = data.getJSONArray("items").let { items -> List(items.length()) { items.getJSONObject(it) } }
    val stores = data.getJSONArray("stores").let { stores -> List(stores.length()) {
        stores.getJSONObject(it).let { row -> DemoStore(row.getString("id"), row.getString("name")) }
    } }
    val products = rows.map { row ->
        Product(row.getString("id"), row.getString("name"), row.getString("brand"), row.getString("category"),
            row.getString("unit"), row.getString("demo_summary"), row.getJSONArray("related_ids").let { ids ->
                List(ids.length()) { ids.getString(it) }
            })
    }
    fun offer(id: String, storeId: String): DemoOffer {
        val stores = rows.first { it.getString("id") == id }.getJSONArray("stores")
        val row = (0 until stores.length()).map { stores.getJSONObject(it) }.first { it.getString("store_id") == storeId }
        return DemoOffer(row.getInt("price"), row.getInt("quantity"))
    }
    fun product(id: String) = products.firstOrNull { it.id == id }
    fun related(product: Product) = product.relatedIds.mapNotNull(::product).filter { it.id != product.id }
    companion object { fun money(value: Int) = "${NumberFormat.getNumberInstance(Locale.KOREA).format(value)}원" }
}

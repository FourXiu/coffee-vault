const INGREDIENT_KINDS = [
  ['MILK', '牛奶'], ['COCONUT_WATER', '椰子水'], ['COCONUT_MILK', '椰乳'],
  ['OAT_MILK', '燕麦奶'], ['SYRUP', '糖浆'], ['OTHER', '其他'],
]
export const ingredientKindLabel = (kind) => INGREDIENT_KINDS.find(([value]) => value === kind)?.[1] || kind || '其他'

export function batchPricePerGram(batch) {
  if (!batch) return 0
  if (Number(batch.pricePerGram) > 0) return Number(batch.pricePerGram)
  if (Number(batch.purchasePrice) > 0 && Number(batch.initialGrams) > 0) return Number(batch.purchasePrice) / Number(batch.initialGrams)
  return 0
}

export function recordIngredients(record) {
  if (Array.isArray(record?.ingredients) && record.ingredients.length) return record.ingredients
  if (record?.ingredientsJson) {
    try {
      const items = JSON.parse(record.ingredientsJson)
      if (Array.isArray(items) && items.length) return items
    } catch (_) {}
  }
  return record?.ingredientId ? [{
    ingredientId: record.ingredientId, amountMl: record.ingredientMl || 0,
    name: record.ingredientName, kind: record.ingredientKind,
    volumeMl: record.ingredientVolumeMl, price: record.ingredientPrice,
  }] : []
}

function fmtAmount(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '0'
  return parseFloat(n.toFixed(2)).toString()
}

/** 这杯的最终总液量（ml）：优先手填的总容量，否则合计浓缩液 + 各原料 + 冰（1g≈1ml）。 */
export function totalLiquidMl(record) {
  if (record.totalMl != null && Number(record.totalMl) > 0) return Number(record.totalMl)
  const concentrate = record.concentrateGrams != null
    ? Number(record.concentrateGrams)
    : Number(record.yieldGrams || 0) * Number(record.espressoShots || 1)
  const items = recordIngredients(record)
  const liquid = items.length
    ? items.reduce((s, it) => s + Number(it.amountMl || 0), 0)
    : Number(record.waterMl || 0) + Number(record.milkMl || 0)
  return concentrate + liquid + Number(record.iceGrams || 0)
}

/** 原料配比参数块：浓缩份数、浓缩克数 + 每一种原料及其用量 + 总液量、最终粉液比。 */
export function recipeParamsOf(record, ingredientMap = {}) {
  const concentrateGrams = record.concentrateGrams != null
    ? record.concentrateGrams
    : Number(record.yieldGrams || 0) * Number(record.espressoShots || 0)
  const out = [
    ['浓缩用量', `${fmtAmount(record.espressoShots || 0)} 份 ${fmtAmount(concentrateGrams)} g`],
  ]
  recordIngredients(record)
    .filter((item) => Number(item.amountMl) > 0)
    .forEach((item) => {
      const name = item.name || ingredientMap[Number(item.ingredientId)]?.name || '原料'
      out.push([name, `${fmtAmount(item.amountMl)}ml`])
    })
  const total = totalLiquidMl(record)
  if (total > 0) out.push(['总液量', `${fmtAmount(total)}ml`])
  const dose = Number(record.doseGrams || 0)
  if (dose > 0 && total > 0) out.push(['最终粉液比', `1:${(total / dose).toFixed(2)}`])
  return out
}

export function recordCost(record, batch, ingredient) {
  const bean = batchPricePerGram(batch) * Number(record.doseGrams || 0)
  const liquid = recordIngredients(record).reduce((sum, item) => {
    const volume = Number(item.volumeMl || 0)
    const price = Number(item.price || 0)
    return sum + (volume > 0 ? price / volume * Number(item.amountMl || 0) : 0)
  }, 0)
  return { bean, liquid, total: bean + liquid, configured: batchPricePerGram(batch) > 0 }
}

export function money(v) {
  return `¥${Number(v || 0).toFixed(2)}`
}

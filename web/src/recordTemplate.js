/** 浓缩份数统一四舍五入保留两位小数。 */
export function roundShots(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.round(n * 100) / 100
}

/** 由浓缩克数与单次出液量计算浓缩份数，保留两位小数。 */
export function espressoShotsFromGrams(concentrateGrams, yieldGrams) {
  const grams = Number(concentrateGrams)
  const yieldValue = Number(yieldGrams)
  return yieldValue > 0 && Number.isFinite(grams) ? roundShots(grams / yieldValue) : 0
}

/** 由浓缩份数与单次出液量计算浓缩克数，保留两位小数。 */
export function concentrateGramsFromShots(espressoShots, yieldGrams) {
  const shots = Number(espressoShots)
  const yieldValue = Number(yieldGrams)
  return shots > 0 && yieldValue > 0 && Number.isFinite(shots) && Number.isFinite(yieldValue)
    ? Math.round(shots * yieldValue * 100) / 100
    : 0
}

export function findRecordTemplate({ batches, beans, records, beanId, drinkType, excludeRecordId = null }) {
  const batchMap = new Map(batches.map((b) => [b.id, b]))
  const beanMap = new Map(beans.map((b) => [b.id, b]))
  const candidates = records
    .filter((r) => r.favorite && Number(r.espressoShots) > 0 && r.drinkType === drinkType && r.id !== excludeRecordId && batchMap.has(r.batchId) && beanMap.has(batchMap.get(r.batchId).beanId))
    .sort((a, b) => b.timestamp - a.timestamp || b.id - a.id)
  if (!candidates.length) return null
  const sameBean = candidates.filter((r) => batchMap.get(r.batchId).beanId === beanId)
  if (sameBean.length) return { record: sameBean[0], level: 'favoriteBean', includeExtraction: false }
  const roastLevel = beanMap.get(beanId)?.roastLevel
  const sameRoast = candidates.filter((r) => beanMap.get(batchMap.get(r.batchId).beanId)?.roastLevel === roastLevel)
  if (sameRoast.length) return { record: sameRoast[0], level: 'roast', includeExtraction: false }
  return { record: candidates[0], level: 'drink', includeExtraction: false }
}

function scaledMl(value, ratio) {
  if (value == null || value === '') return ''
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  return String(Math.round(number * ratio * 10) / 10)
}

function scaledRecipeText(text, ratio) {
  return String(text || '').replace(/(\d+(?:\.\d+)?)\s*(ml|毫升)/gi, (_, value, unit) =>
    `${Math.round(Number(value) * ratio * 10) / 10}${unit}`)
}

export function applyRecipeItems(draft, items, purchases) {
  const shots = Number(draft.espressoShots)
  if (!(shots > 0) || !Array.isArray(items)) return draft
  const ingredients = items.filter((item) => item.ingredientId && Number(item.amountMl) > 0).map((item) => ({
    ingredientId: Number(item.ingredientId), amountMl: Math.round(Number(item.amountMl) * shots * 10) / 10,
  })).filter((item) => purchases.some((p) => p.id === item.ingredientId))
  return { ...draft, ingredients }
}

export function applyRecordTemplate(draft, match, purchases) {
  if (!match) return draft
  const r = match.record
  const currentShots = Number(draft.espressoShots)
  const sourceShots = Number(r.espressoShots)
  const ratio = Number.isFinite(currentShots) && currentShots > 0 && Number.isFinite(sourceShots) && sourceShots > 0
    ? currentShots / sourceShots : null
  if (ratio == null) return draft
  let sourceItems = Array.isArray(r.ingredients) ? r.ingredients : []
  if (!sourceItems.length && r.ingredientsJson) {
    try { sourceItems = JSON.parse(r.ingredientsJson) } catch (_) {}
  }
  if (!sourceItems.length && r.ingredientId) sourceItems = [{ ingredientId: r.ingredientId, amountMl: r.ingredientMl }]
  const ingredients = sourceItems.filter((item) => purchases.some((p) => p.id === Number(item.ingredientId))).map((item) => ({
    ingredientId: Number(item.ingredientId), amountMl: scaledMl(item.amountMl, ratio),
  }))
  return {
    ...draft, drinkType: r.drinkType, ingredients,
    waterMl: '', isColdWater: false,
    milkMl: '', milkType: '', milkFrothed: false,
    ingredientId: null, ingredientMl: '', ingredientName: null, ingredientKind: null,
    ingredientVolumeMl: null, ingredientPrice: null,
    syrup: r.syrup || '', totalMl: scaledMl(r.totalMl, ratio),
    customIngredients: scaledRecipeText(r.customIngredients, ratio),
  }
}

export function recordTemplateMessage(match) {
  if (!match) return ''
  if (match.level === 'favoriteBean') return '已匹配最近一条同豆子、同饮品类型的收藏记录，并按当前浓缩份数比例填写配料'
  if (match.level === 'roast') return '已匹配同饮品类型、同烘焙度最近一条收藏记录，并按当前浓缩份数比例填写配料'
  return '已匹配同饮品类型最近一条收藏记录，并按当前浓缩份数比例填写配料'
}

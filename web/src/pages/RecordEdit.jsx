import React, { useEffect, useState } from 'react'
import { api } from '../api'
import { Field, ComboField, Checkbox, StarInput, Modal, optionPairs, optionLabel, optionDefault, optionDefaultDose, optionRecipe, optionRecipeItems, fmtNum } from '../components'
import { imageUrl } from './Beans'
import { ingredientKindLabel } from '../cost'
import { findRecordTemplate, applyRecordTemplate, applyRecipeItems, recordTemplateMessage, espressoShotsFromGrams, concentrateGramsFromShots, roundShots } from '../recordTemplate'

function toLocalInput(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function fromLocalInput(v) {
  if (!v) return Date.now()
  const [date, time = '00:00'] = v.split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0).getTime()
}

const emptyDraft = {
  batchId: '', timestamp: Date.now(), ambientTemp: null, ambientHumidity: null, doseGrams: '', grindSetting: '', basketType: '', waterTemp: '',
  extractionSeconds: '', yieldGrams: '', preInfusionSeconds: '', pressure: '',
  drinkType: 'AMERICANO', espressoShots: '1', concentrateGrams: '',
  milkMl: null, milkType: null, ingredientId: '', ingredientMl: '', ingredients: [],
  ingredientName: null, ingredientKind: null, ingredientVolumeMl: null, ingredientPrice: null,
  milkFrothed: false, syrup: '', iceGrams: '', totalMl: '',
  customIngredients: '', hasRatings: true,
  acidity: 0, sweetness: 0, bitterness: 0, body: 0, aroma: 0, overall: 0,
  tastingNote: '', favorite: false, photos: [],
}

function lastParamsForBean(batches, records, beanId) {
  const last = records
    .filter((r) => batches.find((b) => b.id === r.batchId)?.beanId === beanId)
    .sort((a, b) => b.timestamp - a.timestamp)[0]
  if (!last) return null
  return {
    doseGrams: String(last.doseGrams),
    grindSetting: last.grindSetting || '',
    basketType: last.basketType || '',
    waterTemp: last.waterTemp == null ? '' : String(last.waterTemp),
    yieldGrams: String(last.yieldGrams),
    extractionSeconds: String(last.extractionSeconds),
  }
}

export function RecordEditPage({ recordId, batchId, templateRecordId, onBack }) {
  const [draft, setDraft] = useState(emptyDraft)
  const [batches, setBatches] = useState([])
  const [beans, setBeans] = useState([])
  const [beanMap, setBeanMap] = useState({})
  const [basketTypes, setBasketTypes] = useState([])
  const [ingredients, setIngredients] = useState([])
  const [purchases, setPurchases] = useState([])
  const [records, setRecords] = useState([])
  const [error, setError] = useState('')
  const [showDelete, setShowDelete] = useState(false)
  const [templateNotice, setTemplateNotice] = useState('')
  const selectedRecipe = optionRecipe('drinkType', draft.drinkType)
  const selectedRecipeItems = optionRecipeItems('drinkType', draft.drinkType)

  const set = (key, value) => setDraft((d) => {
    const next = { ...d, [key]: value }
    if (key === 'concentrateGrams') {
      // 只有改浓缩克数时才反算浓缩份数
      next.espressoShots = Number(next.concentrateGrams) > 0 && Number(next.yieldGrams) > 0
        ? String(espressoShotsFromGrams(next.concentrateGrams, next.yieldGrams))
        : d.espressoShots
    } else if (key === 'yieldGrams' || key === 'espressoShots') {
      // 改出液量或浓缩份数时按「浓缩份数 × 出液量」重算浓缩克数，浓缩份数不变
      const grams = concentrateGramsFromShots(next.espressoShots, next.yieldGrams)
      next.concentrateGrams = grams > 0 ? String(grams) : d.concentrateGrams
    }
    return next
  })

  const smartFillRecipe = (drinkType = draft.drinkType) => {
    const batch = batches.find((b) => b.id === Number(draft.batchId))
    const match = findRecordTemplate({ batches, beans, records, beanId: batch?.beanId, drinkType, excludeRecordId: recordId })
    setError('')
    if (match) {
      setTemplateNotice(recordTemplateMessage(match))
      setDraft((d) => applyRecordTemplate({ ...d, drinkType }, match, purchases))
      return
    }
    const bound = optionRecipeItems('drinkType', drinkType)
    if (bound.length) {
      setTemplateNotice('没有匹配到收藏记录，已使用设置中绑定的配方，并按当前浓缩份数换算')
      setDraft((d) => applyRecipeItems({ ...d, drinkType }, bound, purchases))
    } else {
      setTemplateNotice('没有匹配到收藏记录，该饮品类型也尚未在设置中绑定配方')
    }
  }

  const selectDrinkType = (drinkType) => {
    // 选择饮品先匹配收藏记录；三级记录都没有时，smartFillRecipe 回退到设置配方。
    smartFillRecipe(drinkType)
  }

  const refreshAmbient = async (ts) => {
    try {
      const res = await api.get(`/api/ambient?timestamp=${ts}`)
      setDraft((d) => (d.timestamp === ts
        ? { ...d, ambientTemp: res.ambientTemp, ambientHumidity: res.ambientHumidity }
        : d))
    } catch (_) {}
  }

  const changeTimestamp = (ms) => {
    setDraft((d) => ({ ...d, timestamp: ms }))
    refreshAmbient(ms)
  }

  useEffect(() => {
    (async () => {
      const [ba, be, bt, ing, recs, purchases] = await Promise.all([
        api.get('/api/batches'), api.get('/api/beans'), api.get('/api/meta/basket-types'),
        api.get('/api/meta/ingredients'), api.get('/api/records'), api.get('/api/ingredients'),
      ])
      setBatches(ba); setBeans(be); setBasketTypes(bt); setIngredients(ing); setRecords(recs); setPurchases(purchases)
      setBeanMap(Object.fromEntries(be.map((b) => [b.id, b])))
      if (!recordId) {
        setDraft((d) => ({
          ...d,
          drinkType: optionDefault('drinkType') || d.drinkType,
          basketType: optionDefault('basketType') || d.basketType,
        }))
      }
      if (recordId) {
        const data = await api.get(`/api/records/${recordId}`)
        const r = data.record
        setDraft({
          ...emptyDraft,
          ...r,
          timestamp: r.timestamp,
          photos: data.photos.map((p) => imageUrl(p.path)),
          doseGrams: String(r.doseGrams), grindSetting: r.grindSetting,
          waterTemp: r.waterTemp == null ? '' : String(r.waterTemp),
          extractionSeconds: String(r.extractionSeconds), yieldGrams: String(r.yieldGrams),
          preInfusionSeconds: r.preInfusionSeconds == null ? '' : String(r.preInfusionSeconds),
          pressure: r.pressure == null ? '' : String(r.pressure),
          espressoShots: String(roundShots(r.espressoShots) || espressoShotsFromGrams(r.concentrateGrams, r.yieldGrams) || 1),
          waterMl: null, isColdWater: false,
          milkMl: null, milkType: null,
          ingredientId: r.ingredientId == null ? '' : String(r.ingredientId),
          ingredientMl: r.ingredientMl == null ? '' : String(r.ingredientMl),
          ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
          concentrateGrams: String(concentrateGramsFromShots(roundShots(r.espressoShots) || espressoShotsFromGrams(r.concentrateGrams, r.yieldGrams) || 1, r.yieldGrams)),
          iceGrams: r.iceGrams == null ? '' : String(r.iceGrams),
          totalMl: r.totalMl == null ? '' : String(r.totalMl),
          milkFrothed: !!r.milkFrothed, favorite: !!r.favorite,
          customIngredients: r.customIngredients || '', hasRatings: r.hasRatings !== 0,
        })
      } else if (templateRecordId) {
        const template = recs.find((r) => r.id === Number(templateRecordId)) || (await api.get(`/api/records/${Number(templateRecordId)}`)).record
        if (template) {
          const validIds = new Set(purchases.map((p) => p.id))
          let sourceItems = Array.isArray(template.ingredients) ? template.ingredients : []
          if (!sourceItems.length && template.ingredientsJson) {
            try { sourceItems = JSON.parse(template.ingredientsJson) } catch (_) {}
          }
          if (!sourceItems.length && template.ingredientId) {
            sourceItems = [{ ingredientId: template.ingredientId, amountMl: template.ingredientMl }]
          }
          const ingredients = sourceItems
            .filter((item) => validIds.has(Number(item.ingredientId)) && Number(item.amountMl) > 0)
            .map((item) => ({ ingredientId: Number(item.ingredientId), amountMl: Number(item.amountMl) }))
          const first = ingredients[0]
          const now = Date.now()
          const templateShots = roundShots(template.espressoShots) ||
            espressoShotsFromGrams(template.concentrateGrams, template.yieldGrams) || 1
          const templateBatch = ba.find((b) => b.id === template.batchId)
          const fallbackBatch = (Number(templateBatch?.remainingGrams || 0) <= 0.05)
            ? ba.find((b) => b.beanId === templateBatch?.beanId && Number(b.remainingGrams) > 0.05)
            : null
          setDraft((d) => ({
            ...d,
            batchId: fallbackBatch ? fallbackBatch.id : template.batchId, timestamp: now,
            ambientTemp: null, ambientHumidity: null,
            doseGrams: String(template.doseGrams), grindSetting: template.grindSetting || '',
            basketType: template.basketType || '',
            waterTemp: template.waterTemp == null ? '' : String(template.waterTemp),
            extractionSeconds: String(template.extractionSeconds), yieldGrams: String(template.yieldGrams),
            preInfusionSeconds: template.preInfusionSeconds == null ? '' : String(template.preInfusionSeconds),
            pressure: template.pressure == null ? '' : String(template.pressure),
            drinkType: template.drinkType,
            espressoShots: String(templateShots),
            concentrateGrams: String(concentrateGramsFromShots(templateShots, template.yieldGrams)),
            ingredients,
            waterMl: null, isColdWater: false,
            milkMl: null, milkType: null, milkFrothed: !!template.milkFrothed,
            ingredientId: first ? String(first.ingredientId) : '',
            ingredientMl: first ? String(first.amountMl) : '',
            ingredientName: null, ingredientKind: null, ingredientVolumeMl: null, ingredientPrice: null,
            syrup: template.syrup || '',
            iceGrams: template.iceGrams == null ? '' : String(template.iceGrams),
            totalMl: template.totalMl == null ? '' : String(template.totalMl),
            customIngredients: template.customIngredients || '',
            hasRatings: false, acidity: 0, sweetness: 0, bitterness: 0, body: 0, aroma: 0, overall: 0,
            tastingNote: '', favorite: false, photos: [],
          }))
          setTemplateNotice('已应用萃取建议中的配方，时间默认为当前时间')
          refreshAmbient(now)
        }
      } else if (batchId) {
        const target = batchId
        const infos = await Promise.all(ba.filter((b) => b.id === Number(target)).map((b) => api.get(`/api/batches/${b.id}/info`)))
        const settings = await api.get('/api/settings')
        const info = infos[0]
        const bean = be.find((b) => b.id === ba.find((x) => x.id === Number(target))?.beanId)
        const level = bean?.roastLevel || 'MEDIUM'
        const dose = info?.estimateBasis?.match(/[\d.]+/)?.[0] || optionDefaultDose(level) || settings.doseMedium || 19
        const params = lastParamsForBean(ba, recs, ba.find((b) => b.id === Number(target))?.beanId)
        setDraft((d) => ({ ...d, batchId: Number(target), doseGrams: String(dose), ...(params || {}) }))
      }
    })()
  }, [recordId, batchId, templateRecordId])

  const reuseLast = async () => {
    const records = await api.get('/api/records')
    if (!records.length) { setError('还没有历史记录可以复用'); return }
    const last = records[0]
    setDraft((d) => ({
      ...d,
      doseGrams: String(last.doseGrams), grindSetting: last.grindSetting, basketType: last.basketType,
      waterTemp: last.waterTemp == null ? '' : String(last.waterTemp),
      extractionSeconds: String(last.extractionSeconds), yieldGrams: String(last.yieldGrams),
      preInfusionSeconds: last.preInfusionSeconds == null ? '' : String(last.preInfusionSeconds),
      pressure: last.pressure == null ? '' : String(last.pressure),
      drinkType: last.drinkType,
      espressoShots: String(roundShots(last.espressoShots) || espressoShotsFromGrams(last.concentrateGrams, last.yieldGrams) || 1),
      concentrateGrams: String(concentrateGramsFromShots(roundShots(last.espressoShots) || espressoShotsFromGrams(last.concentrateGrams, last.yieldGrams) || 1, last.yieldGrams)),
      ingredients: Array.isArray(last.ingredients) ? last.ingredients : (last.ingredientId ? [{ ingredientId: last.ingredientId, amountMl: last.ingredientMl || 0 }] : []),
      waterMl: null, isColdWater: false, milkMl: null, milkType: null,
      ingredientId: last.ingredientId ? String(last.ingredientId) : '',
      ingredientMl: last.ingredientMl == null ? '' : String(last.ingredientMl),
      ingredientName: null, ingredientKind: null, ingredientVolumeMl: null, ingredientPrice: null,
      milkFrothed: !!last.milkFrothed,
      syrup: last.syrup || '', iceGrams: last.iceGrams == null ? '' : String(last.iceGrams),
      totalMl: last.totalMl == null ? '' : String(last.totalMl),
      customIngredients: last.customIngredients || '', hasRatings: last.hasRatings !== 0,
    }))
  }

  const addPhotos = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 3 - draft.photos.length)
    for (const f of files) {
      try {
        const res = await api.upload(f)
        setDraft((d) => ({ ...d, photos: [...d.photos, res.url || imageUrl(res.path)] }))
      } catch (err) {
        setError('照片上传失败：' + err.message)
      }
    }
    e.target.value = ''
  }

  const save = async () => {
    if (!draft.batchId || !draft.doseGrams || !draft.extractionSeconds || !draft.yieldGrams) {
      setError('请填写批次、粉量、萃取时间和出液量'); return
    }
    const num = (v) => v === '' || v == null ? null : Number(v)
    const espressoShots = roundShots(num(draft.espressoShots)) ||
      espressoShotsFromGrams(num(draft.concentrateGrams), draft.yieldGrams) || 1
    const concentrateGrams = concentrateGramsFromShots(espressoShots, draft.yieldGrams) || null
    const ingredients = draft.ingredients.filter((item) => item.ingredientId && Number(item.amountMl) > 0).map((item) => ({
      ingredientId: Number(item.ingredientId), amountMl: Number(item.amountMl),
    }))
    const payload = {
      batchId: Number(draft.batchId), timestamp: draft.timestamp,
      ambientTemp: draft.ambientTemp ?? null, ambientHumidity: draft.ambientHumidity ?? null,
      doseGrams: Number(draft.doseGrams), grindSetting: draft.grindSetting, basketType: draft.basketType,
      waterTemp: num(draft.waterTemp), extractionSeconds: Number(draft.extractionSeconds),
      yieldGrams: Number(draft.yieldGrams), preInfusionSeconds: num(draft.preInfusionSeconds), pressure: num(draft.pressure),
      drinkType: draft.drinkType, espressoShots, concentrateGrams,
      ingredients, ingredientsJson: JSON.stringify(ingredients),
      waterMl: null, isColdWater: false,
      milkMl: null, milkType: null,
      ingredientId: draft.ingredientId ? Number(draft.ingredientId) : null, ingredientMl: num(draft.ingredientMl),
      ingredientName: draft.ingredientName, ingredientKind: draft.ingredientKind,
      ingredientVolumeMl: draft.ingredientVolumeMl, ingredientPrice: draft.ingredientPrice,
      milkFrothed: draft.milkFrothed,
      syrup: draft.syrup || null, iceGrams: num(draft.iceGrams), totalMl: num(draft.totalMl),
      customIngredients: draft.customIngredients, hasRatings: draft.hasRatings,
      acidity: draft.hasRatings ? draft.acidity : 0,
      sweetness: draft.hasRatings ? draft.sweetness : 0,
      bitterness: draft.hasRatings ? draft.bitterness : 0,
      body: draft.hasRatings ? draft.body : 0,
      aroma: draft.hasRatings ? draft.aroma : 0,
      overall: draft.hasRatings ? draft.overall : 0,
      tastingNote: draft.tastingNote, favorite: draft.favorite, photos: draft.photos,
    }
    try {
      if (recordId) await api.put(`/api/records/${recordId}`, payload)
      else await api.post('/api/records', payload)
      onBack()
    } catch (err) {
      setError('保存失败：' + err.message)
    }
  }

  const remove = async () => {
    try {
      await api.delete(`/api/records/${recordId}`)
      onBack()
    } catch (err) {
      setError('删除失败：' + err.message)
    }
  }

  const availableBatches = batches.filter((b) => b.remainingGrams > 0 || b.id === Number(draft.batchId))

  return (
    <>
      <div className="form-grid">
      <div className="card">
        <div className="row-between" style={{ marginBottom: 10 }}>
          <div className="title" style={{ margin: 0 }}>1 萃取参数</div>
          {!recordId && <button className="btn btn-sm btn-outline" onClick={reuseLast}>复用上次配方</button>}
        </div>
        <Field label="豆子批次" required options={availableBatches.map((b) => {
          const bean = beanMap[b.beanId]
          const roast = bean ? optionLabel('roastLevel', bean.roastLevel) : '未知'
          return { value: b.id, label: `${bean?.name || '未知'} · ${roast} · ${new Date(b.roastDate).toLocaleDateString('zh-CN')} · 剩 ${fmtNum(b.remainingGrams)}g` }
        })}
          value={draft.batchId} onChange={(v) => {
            const id = v ? Number(v) : ''
            set('batchId', id)
            const params = lastParamsForBean(batches, records, batches.find((b) => b.id === id)?.beanId)
            if (params) setDraft((d) => ({ ...d, ...params }))
          }} />
        <div className="field" style={{ marginTop: 10 }}>
          <label className="required">日期与时间</label>
          <input type="datetime-local" value={toLocalInput(draft.timestamp)}
            onChange={(e) => changeTimestamp(fromLocalInput(e.target.value))} />
          <div className="muted small" style={{ marginTop: 4 }}>
            室内温湿度：{draft.ambientTemp != null ? `${draft.ambientTemp}℃` : '—'} / {draft.ambientHumidity != null ? `${draft.ambientHumidity}%` : '—'}
            <button type="button" className="btn btn-sm btn-outline" style={{ marginLeft: 8 }}
              onClick={() => refreshAmbient(draft.timestamp)}>重新获取</button>
          </div>
        </div>
        <div className="field-row" style={{ marginTop: 10 }}>
          <Field label="粉量 g" required type="number" value={draft.doseGrams} onChange={(v) => set('doseGrams', v)} />
          <Field label="研磨度" required value={draft.grindSetting} onChange={(v) => set('grindSetting', v)} />
        </div>
        <div style={{ marginTop: 10 }}>
          <Field label="粉碗型号（选填）" options={optionPairs('basketType')} value={draft.basketType} onChange={(v) => set('basketType', v)} />
        </div>
        <div className="field-row" style={{ marginTop: 10 }}>
          <Field label="水温 ℃" type="number" value={draft.waterTemp} onChange={(v) => set('waterTemp', v)} />
          <Field label="萃取时间 s" required type="number" value={draft.extractionSeconds} onChange={(v) => set('extractionSeconds', v)} />
        </div>
        <div className="field-row" style={{ marginTop: 10 }}>
          <Field label="出液量 g" required type="number" value={draft.yieldGrams} onChange={(v) => set('yieldGrams', v)} />
          <Field label="预浸泡 s" type="number" value={draft.preInfusionSeconds} onChange={(v) => set('preInfusionSeconds', v)} />
        </div>
        <div style={{ marginTop: 10 }}>
          <Field label="压力 bar" type="number" value={draft.pressure} onChange={(v) => set('pressure', v)} />
        </div>
      </div>

      <div className="card">
        <div className="title">2 成品配比</div>
        <Field label="饮品类型" required options={optionPairs('drinkType')} value={draft.drinkType} onChange={selectDrinkType} />
        {!recordId && <button className="btn btn-sm btn-outline" style={{ marginTop: 8 }} onClick={() => smartFillRecipe()}>智能匹配并填配方</button>}
        {templateNotice && <div className="muted small" style={{ marginTop: 6 }}>{templateNotice}</div>}
        {selectedRecipe && <div className="cost-row" style={{ alignItems: 'flex-start' }}>
          <div><div className="muted small">绑定配方</div><div>{selectedRecipe}</div></div>
          <button className="btn btn-sm btn-outline" onClick={() => setDraft((d) => applyRecipeItems(d, selectedRecipeItems, purchases))}>应用配方原料</button>
        </div>}
        <div className="field-row" style={{ marginTop: 10 }}>
          <Field label="浓缩克数" required type="number" value={draft.concentrateGrams} onChange={(v) => set('concentrateGrams', v)} />
          <Field label="浓缩份数" required type="number" value={draft.espressoShots} onChange={(v) => set('espressoShots', v)} />
        </div>
        <div className="title" style={{ margin: '10px 0 6px' }}>本杯原料</div>
        {(draft.ingredients || []).map((item, index) => (
          <div className="field-row" key={`${item.ingredientId}-${index}`} style={{ marginBottom: 8 }}>
            <Field label="原料" options={purchases.map((p) => ({ value: String(p.id), label: `${ingredientKindLabel(p.kind)} · ${p.name}` }))} value={String(item.ingredientId)} onChange={(v) => setDraft((d) => ({ ...d, ingredients: d.ingredients.map((x, i) => i === index ? { ...x, ingredientId: Number(v) } : x) }))} />
            <Field label="用量 ml" type="number" value={item.amountMl} onChange={(v) => setDraft((d) => ({ ...d, ingredients: d.ingredients.map((x, i) => i === index ? { ...x, amountMl: v } : x) }))} />
            <button className="btn btn-sm btn-danger" onClick={() => setDraft((d) => ({ ...d, ingredients: d.ingredients.filter((_, i) => i !== index) }))}>删除</button>
          </div>
        ))}
        <button className="btn btn-sm btn-outline" onClick={() => setDraft((d) => ({ ...d, ingredients: [...d.ingredients, { ingredientId: purchases[0]?.id || '', amountMl: '' }] }))}>＋ 添加原料</button>
        {!purchases.length && <div className="muted small" style={{ marginTop: 6 }}>请先到「设置 → 原料采购与成本」填写原料型号、容量和单价。</div>}
        <div className="field-row">
          <Field label="糖浆" value={draft.syrup} onChange={(v) => set('syrup', v)} />
          <Field label="冰量 g" type="number" value={draft.iceGrams} onChange={(v) => set('iceGrams', v)} />
        </div>
        <div style={{ marginTop: 10 }}><Field label="总容量 ml" type="number" value={draft.totalMl} onChange={(v) => set('totalMl', v)} /></div>
        <div style={{ marginTop: 10 }}>
          <ComboField label="其他添加 / 配方（如：椰子水 150ml）" value={draft.customIngredients}
            onChange={(v) => set('customIngredients', v)} suggestions={ingredients} />
        </div>
      </div>

      <div className="card">
        <div className="title">3 饮用体验</div>
        <div style={{ margin: '10px 0' }}>
          <Checkbox label="只写整体反馈，不评星级" checked={!draft.hasRatings} onChange={(v) => set('hasRatings', !v)} />
        </div>
        {draft.hasRatings && <>
          {[['酸质', 'acidity'], ['甜度', 'sweetness'], ['苦度', 'bitterness'], ['醇厚度', 'body'], ['香味强度', 'aroma']].map(([label, key]) => (
            <div className="row-between" key={key} style={{ margin: '8px 0' }}>
              <span>{label}</span>
              <StarInput value={draft[key]} onChange={(v) => set(key, v)} size={26} />
            </div>
          ))}
          <div className="row-between" style={{ margin: '12px 0' }}>
            <span className="bold">总评</span>
            <StarInput value={draft.overall} onChange={(v) => set('overall', v)} size={32} />
          </div>
        </>}
        <Field label={draft.hasRatings ? '风味备注' : '整体反馈'} multi value={draft.tastingNote} onChange={(v) => set('tastingNote', v)} />
        <div style={{ margin: '10px 0' }}><Checkbox label="值得复刻（收藏）" checked={draft.favorite} onChange={(v) => set('favorite', v)} /></div>
      </div>

      <div className="card">
        <div className="title">4 照片（最多 3 张）</div>
        <div className="photo-grid">
          {draft.photos.map((p, i) => (
            <div key={i} style={{ position: 'relative' }}>
              <img src={imageUrl(p)} alt="" />
              <button onClick={() => set('photos', draft.photos.filter((_, j) => j !== i))}
                style={{ position: 'absolute', top: 2, right: 2, background: 'rgba(0,0,0,.6)', color: '#fff', border: 'none', borderRadius: '50%', width: 22, height: 22 }}>×</button>
            </div>
          ))}
        </div>
        {draft.photos.length < 3 && <input type="file" accept="image/*" multiple onChange={addPhotos} style={{ marginTop: 10 }} />}
      </div>
      </div>

      <div className="form-actions">
        {error && <div className="error">{error}</div>}
        <button className="btn btn-block" onClick={save}>保存</button>
        {!!recordId && <button className="btn btn-danger btn-block" onClick={() => setShowDelete(true)}>删除这条记录</button>}
      </div>

      {showDelete && (
        <Modal title="删除记录" onClose={() => setShowDelete(false)}
          actions={<><button className="btn btn-outline" onClick={() => setShowDelete(false)}>取消</button><button className="btn btn-danger" onClick={remove}>删除</button></>}>
          确定删除这条记录吗？豆量会退回批次。
        </Modal>
      )}
    </>
  )
}

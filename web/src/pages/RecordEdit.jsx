import React, { useEffect, useState } from 'react'
import { api } from '../api'
import { Field, ComboField, Checkbox, StarInput, Modal, optionPairs, optionLabel, optionDefault, optionDefaultDose, fmtNum } from '../components'
import { imageUrl } from './Beans'

const emptyDraft = {
  batchId: '', timestamp: Date.now(), doseGrams: '', grindSetting: '', basketType: '', waterTemp: '',
  extractionSeconds: '', yieldGrams: '', preInfusionSeconds: '', pressure: '',
  drinkType: 'AMERICANO', espressoShots: '1', waterMl: '', isColdWater: false,
  milkMl: '', milkType: '', milkFrothed: false, syrup: '', iceGrams: '', totalMl: '',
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

export function RecordEditPage({ recordId, batchId, onBack }) {
  const [draft, setDraft] = useState(emptyDraft)
  const [batches, setBatches] = useState([])
  const [beans, setBeans] = useState([])
  const [beanMap, setBeanMap] = useState({})
  const [basketTypes, setBasketTypes] = useState([])
  const [ingredients, setIngredients] = useState([])
  const [milkTypes, setMilkTypes] = useState([])
  const [records, setRecords] = useState([])
  const [error, setError] = useState('')
  const [showDelete, setShowDelete] = useState(false)

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }))

  useEffect(() => {
    (async () => {
      const [ba, be, bt, ing, mt, recs] = await Promise.all([
        api.get('/api/batches'), api.get('/api/beans'), api.get('/api/meta/basket-types'),
        api.get('/api/meta/ingredients'), api.get('/api/meta/milk-types'), api.get('/api/records'),
      ])
      setBatches(ba); setBeans(be); setBasketTypes(bt); setIngredients(ing); setMilkTypes(mt); setRecords(recs)
      setBeanMap(Object.fromEntries(be.map((b) => [b.id, b])))
      if (!recordId) {
        setDraft((d) => ({
          ...d,
          drinkType: optionDefault('drinkType') || d.drinkType,
          basketType: optionDefault('basketType') || d.basketType,
          milkType: optionDefault('milkType') || d.milkType,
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
          espressoShots: String(r.espressoShots),
          waterMl: r.waterMl == null ? '' : String(r.waterMl),
          milkMl: r.milkMl == null ? '' : String(r.milkMl),
          iceGrams: r.iceGrams == null ? '' : String(r.iceGrams),
          totalMl: r.totalMl == null ? '' : String(r.totalMl),
          isColdWater: !!r.isColdWater, milkFrothed: !!r.milkFrothed, favorite: !!r.favorite,
          customIngredients: r.customIngredients || '', hasRatings: r.hasRatings !== 0,
        })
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
  }, [recordId, batchId])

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
      drinkType: last.drinkType, espressoShots: String(last.espressoShots),
      waterMl: last.waterMl == null ? '' : String(last.waterMl),
      isColdWater: !!last.isColdWater, milkMl: last.milkMl == null ? '' : String(last.milkMl),
      milkType: last.milkType || '', milkFrothed: !!last.milkFrothed,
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
    const payload = {
      batchId: Number(draft.batchId), timestamp: draft.timestamp,
      doseGrams: Number(draft.doseGrams), grindSetting: draft.grindSetting, basketType: draft.basketType,
      waterTemp: num(draft.waterTemp), extractionSeconds: Number(draft.extractionSeconds),
      yieldGrams: Number(draft.yieldGrams), preInfusionSeconds: num(draft.preInfusionSeconds), pressure: num(draft.pressure),
      drinkType: draft.drinkType, espressoShots: Number(draft.espressoShots) || 1,
      waterMl: num(draft.waterMl), isColdWater: draft.isColdWater,
      milkMl: num(draft.milkMl), milkType: draft.milkType || null, milkFrothed: draft.milkFrothed,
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
          <label className="required">日期</label>
          <input type="date" value={new Date(draft.timestamp).toISOString().slice(0, 10)}
            onChange={(e) => set('timestamp', new Date(`${e.target.value}T12:00:00`).getTime())} />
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
        <Field label="饮品类型" required options={optionPairs('drinkType')} value={draft.drinkType} onChange={(v) => set('drinkType', v)} />
        <div className="field-row" style={{ marginTop: 10 }}>
          <Field label="浓缩份数" required type="number" value={draft.espressoShots} onChange={(v) => set('espressoShots', v)} />
          <Field label="水量 ml" type="number" value={draft.waterMl} onChange={(v) => set('waterMl', v)} />
        </div>
        <div style={{ margin: '10px 0' }}><Checkbox label="冷水" checked={draft.isColdWater} onChange={(v) => set('isColdWater', v)} /></div>
        <div className="field-row">
          <Field label="奶量 ml" type="number" value={draft.milkMl} onChange={(v) => set('milkMl', v)} />
          <Field label="奶种（选填）" options={optionPairs('milkType')} value={draft.milkType} onChange={(v) => set('milkType', v)} />
        </div>
        <div style={{ margin: '10px 0' }}><Checkbox label="奶已打发" checked={draft.milkFrothed} onChange={(v) => set('milkFrothed', v)} /></div>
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

      {error && <div className="error" style={{ marginBottom: 10 }}>{error}</div>}
      <button className="btn btn-block" onClick={save}>保存</button>
      {!!recordId && <button className="btn btn-danger btn-block" style={{ marginTop: 10 }} onClick={() => setShowDelete(true)}>删除这条记录</button>}
      <div style={{ height: 20 }} />

      {showDelete && (
        <Modal title="删除记录" onClose={() => setShowDelete(false)}
          actions={<><button className="btn btn-outline" onClick={() => setShowDelete(false)}>取消</button><button className="btn btn-danger" onClick={remove}>删除</button></>}>
          确定删除这条记录吗？豆量会退回批次。
        </Modal>
      )}
    </>
  )
}

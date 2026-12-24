import React, { useEffect, useState } from 'react'
import { api } from '../api'
import { Field, Checkbox, Modal, RoastBadge, optionPairs, optionLabel, optionDefault, fmtNum } from '../components'
import { ImageCropper } from '../ImageCropper'

// 该豆子最近一次收藏的萃取记录：按 beanId 找批次，再取 favorite 记录里 timestamp 最大的一条
export function latestFavoriteForBean(batches, records, beanId) {
  const batchIds = new Set(batches.filter((b) => b.beanId === beanId).map((b) => b.id))
  return records
    .filter((r) => batchIds.has(r.batchId) && !!r.favorite)
    .sort((a, b) => b.timestamp - a.timestamp)[0] || null
}

const emptyBean = {
  name: '', roaster: '', roastLevel: 'MEDIUM', origin: '', varietal: '', isBlend: false,
  imagePath: '', components: [], recommendedRestDays: 0,
}

export function BeansPage({ onBeanClick, onShowRecords }) {
  const [beans, setBeans] = useState([])
  const [editing, setEditing] = useState(null)
  const [showModal, setShowModal] = useState(false)
  const [roasters, setRoasters] = useState([])
  const [varietals, setVarietals] = useState([])
  const [processMethods, setProcessMethods] = useState([])
  const [batches, setBatches] = useState([])
  const [records, setRecords] = useState([])

  const load = async () => {
    const [b, r, v, p, ba, rec] = await Promise.all([
      api.get('/api/beans'), api.get('/api/meta/roasters'),
      api.get('/api/meta/varietals'), api.get('/api/meta/process-methods'),
      api.get('/api/batches'), api.get('/api/records'),
    ])
    setBeans(b); setRoasters(r); setVarietals(v); setProcessMethods(p)
    setBatches(ba); setRecords(rec)
  }
  useEffect(() => { load() }, [])

  const openNew = () => { setEditing({ ...emptyBean, components: [] }); setShowModal(true) }
  const openEdit = async (bean) => {
    const data = await api.get(`/api/beans/${bean.id}`)
    setEditing({ ...data.bean, components: data.components }); setShowModal(true)
  }

  return (
    <>
      <div className="bean-grid">
        {beans.length === 0 ? <div className="empty">还没有豆子档案</div> : beans.map((bean) => {
          const fav = latestFavoriteForBean(batches, records, bean.id)
          return (
            <div key={bean.id} className="card clickable" onClick={() => onShowRecords?.(bean.id)}>
              {bean.imagePath && <img className="bean-img" src={imageUrl(bean.imagePath)} alt="" />}
              <div className="row-between">
                <span className="bold" style={{ fontSize: 17 }}>{bean.name}</span>
                <span className="row" style={{ gap: 8 }}>
                  <RoastBadge level={bean.roastLevel} />
                  <button className="btn btn-sm btn-outline" onClick={(e) => { e.stopPropagation(); onBeanClick(bean.id) }}>详情</button>
                  <button className="btn btn-sm btn-outline" onClick={(e) => { e.stopPropagation(); openEdit(bean) }}>编辑</button>
                </span>
              </div>
              <div className="param-grid">
                <div className="param-item"><span className="param-label">烘焙商</span><span className="param-value">{bean.roaster || '未填写'}</span></div>
                <div className="param-item"><span className="param-label">{bean.isBlend ? '类型' : '处理法'}</span><span className="param-value">{bean.isBlend ? '拼配' : (bean.processMethod || '未填写')}</span></div>
                {bean.varietal && <div className="param-item"><span className="param-label">豆种</span><span className="param-value">{bean.varietal}</span></div>}
                {bean.origin && <div className="param-item"><span className="param-label">产地</span><span className="param-value">{bean.origin}</span></div>}
              </div>
              {!!bean.isBlend && (bean.components || []).length > 0 && (
                <div style={{ marginTop: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                  <div className="bold small" style={{ marginBottom: 4 }}>组成豆</div>
                  {bean.components.map((c, i) => (
                    <div key={c.id || i} className="muted small">
                      · {[c.origin, c.varietal, c.processMethod, optionLabel('roastLevel', c.roastLevel)].filter(Boolean).join(' · ')}
                    </div>
                  ))}
                </div>
              )}
              {fav && (
                <div className="favorite-recipe">
                  <div className="row-between" style={{ marginBottom: 6 }}>
                    <span className="favorite-recipe-title">♥ 最近收藏的萃取参数</span>
                    <span className="muted small">{new Date(fav.timestamp).toLocaleDateString('zh-CN')}</span>
                  </div>
                  <div className="param-grid">
                    <div className="param-item"><span className="param-label">粉量</span><span className="param-value">{fmtNum(fav.doseGrams)}g</span></div>
                    <div className="param-item"><span className="param-label">研磨</span><span className="param-value">{fav.grindSetting || '—'}</span></div>
                    {fav.waterTemp != null && <div className="param-item"><span className="param-label">水温</span><span className="param-value">{fmtNum(fav.waterTemp)}℃</span></div>}
                    <div className="param-item"><span className="param-label">时间</span><span className="param-value">{fav.extractionSeconds}s</span></div>
                    <div className="param-item"><span className="param-label">出液</span><span className="param-value">{fmtNum(fav.yieldGrams)}g</span></div>
                    {!!fav.doseGrams && <div className="param-item"><span className="param-label">粉液比</span><span className="param-value">1:{(fav.yieldGrams / fav.doseGrams).toFixed(2)}</span></div>}
                  </div>
                  {(fav.basketType || optionLabel('drinkType', fav.drinkType)) && (
                    <div className="muted small" style={{ marginTop: 6 }}>
                      {[fav.basketType, optionLabel('drinkType', fav.drinkType)].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
              )}
              <div className="small" style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)', color: 'var(--primary)' }}>
                查看该豆子的萃取记录 ›
              </div>
            </div>
          )
        })}
      </div>
      <button className="fab" onClick={openNew}>＋</button>
      {showModal && editing && (
        <BeanModal bean={editing} roasters={roasters} varietals={varietals} processMethods={processMethods}
          roastOptions={optionPairs('roastLevel')}
          onClose={() => setShowModal(false)}
          onSaved={async () => { setShowModal(false); await load() }} />
      )}
    </>
  )
}

export function imageUrl(path) {
  if (!path || typeof path !== 'string') return ''
  if (path.startsWith('/photos/')) return path
  const name = path.split(/[\\/]/).pop()
  return name ? `/photos/${encodeURIComponent(name)}` : ''
}

export function BeanModal({ bean, roasters, varietals, processMethods = [], roastOptions = [], onClose, onSaved }) {
  const [form, setForm] = useState({
    ...bean,
    roaster: bean.roaster || optionDefault('roaster'),
    varietal: bean.varietal || optionDefault('varietal'),
    processMethod: bean.processMethod || optionDefault('processMethod'),
    roastLevel: bean.roastLevel || optionDefault('roastLevel') || 'MEDIUM',
    components: bean.components || [],
  })
  const [error, setError] = useState('')
  const [cropSrc, setCropSrc] = useState('')
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const pickImage = (e) => {
    const file = e.target.files?.[0]
    if (file) {
      if (cropSrc) URL.revokeObjectURL(cropSrc)
      setCropSrc(URL.createObjectURL(file))
    }
    e.target.value = ''
  }

  const confirmCrop = async (file) => {
    try {
      const res = await api.upload(file)
      set('imagePath', res.url || imageUrl(res.path))
    } catch (err) {
      setError('图片上传失败：' + err.message)
    } finally {
      if (cropSrc) URL.revokeObjectURL(cropSrc)
      setCropSrc('')
    }
  }

  const addComponent = () => set('components', [...form.components, { name: '', origin: '', varietal: '', processMethod: '', roastLevel: form.roastLevel }])
  const changeRoast = (v) => setForm((f) => ({
    ...f, roastLevel: v,
    components: (f.components || []).map((c) => c.roastLevel === f.roastLevel ? { ...c, roastLevel: v } : c),
  }))
  const updateComponent = (i, k, v) => set('components', form.components.map((c, j) => j === i ? { ...c, [k]: v } : c))
  const removeComponent = (i) => set('components', form.components.filter((_, j) => j !== i))

  const save = async () => {
    if (!form.name || !form.roaster) { setError('请填写豆子名称和烘焙商'); return }
    if (!form.roastLevel) { setError('请选择烘焙度'); return }
    if (form.isBlend && form.components.some((c) => !c.roastLevel)) { setError('请选择组成豆的烘焙度'); return }
    const payload = { ...form, processMethod: form.isBlend ? '' : form.processMethod, components: form.isBlend ? form.components : [] }
    try {
      if (bean.id) await api.put(`/api/beans/${bean.id}`, payload)
      else await api.post('/api/beans', payload)
      onSaved()
    } catch (err) {
      setError('保存失败：' + err.message)
    }
  }

  const remove = async () => {
    if (!window.confirm('确定删除这个豆子吗？其所有批次和萃取记录也会一并删除。')) return
    try {
      await api.delete(`/api/beans/${bean.id}`)
      onSaved()
    } catch (err) {
      setError('删除失败：' + err.message)
    }
  }

  return (
    <>
    <Modal title={bean.id ? '编辑豆子' : '新增豆子'} onClose={onClose}
      actions={<>
        {!!bean.id && <button className="btn btn-danger" onClick={remove}>删除</button>}
        <button className="btn btn-outline" onClick={onClose}>取消</button>
        <button className="btn" onClick={save}>保存</button>
      </>}>
      <div className="row" style={{ marginBottom: 12 }}>
        {form.imagePath && <img src={imageUrl(form.imagePath)} alt="" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8 }} />}
        <input type="file" accept="image/*" onChange={pickImage} />
        {form.imagePath && <button className="btn btn-sm btn-outline" onClick={() => set('imagePath', '')}>清除</button>}
      </div>
      <Field label="豆子名称" required value={form.name} onChange={(v) => set('name', v)} />
      <div style={{ marginTop: 10 }}><Field label="烘焙商" required options={optionPairs('roaster')} value={form.roaster} onChange={(v) => set('roaster', v)} /></div>
      <div style={{ marginTop: 10 }}>
        <Field label="烘焙度" required options={roastOptions} value={form.roastLevel} onChange={changeRoast} />
        <div style={{ marginTop: 6 }}><RoastBadge level={form.roastLevel} /></div>
      </div>
      <div style={{ marginTop: 10 }}>
        <Field label="建议养豆天数（选填）" type="number" value={form.recommendedRestDays ?? 0}
          onChange={(v) => set('recommendedRestDays', Number(v) || 0)} />
      </div>
      {!form.isBlend && (
        <div style={{ marginTop: 10 }}>
          <Field label="处理法（选填）" options={optionPairs('processMethod')} value={form.processMethod || ''} onChange={(v) => set('processMethod', v)} />
        </div>
      )}
      <div style={{ margin: '10px 0' }}>
        <Checkbox label="拼配豆" checked={form.isBlend} onChange={(v) => setForm((f) => ({ ...f, isBlend: v, processMethod: v ? '' : f.processMethod }))} />
      </div>
      {form.isBlend ? (
        <>
          {form.components.map((c, i) => (
            <div key={i} className="card" style={{ padding: 10, marginBottom: 8 }}>
              <div className="row-between"><span className="bold small">组成豆 {i + 1}</span><button className="btn btn-sm btn-danger" onClick={() => removeComponent(i)}>移除</button></div>
              <div style={{ marginTop: 6 }}><Field label="产地" value={c.origin} onChange={(v) => updateComponent(i, 'origin', v)} /></div>
              <div style={{ marginTop: 6 }}><Field label="豆种（选填）" options={optionPairs('varietal')} value={c.varietal} onChange={(v) => updateComponent(i, 'varietal', v)} /></div>
              <div style={{ marginTop: 6 }}><Field label="处理法（选填）" options={optionPairs('processMethod')} value={c.processMethod || ''} onChange={(v) => updateComponent(i, 'processMethod', v)} /></div>
              <div style={{ marginTop: 6 }}><Field label="烘焙度" required options={roastOptions} value={c.roastLevel} onChange={(v) => updateComponent(i, 'roastLevel', v)} /></div>
            </div>
          ))}
          <button className="btn btn-sm btn-outline" onClick={addComponent}>＋ 添加组成豆</button>
        </>
      ) : (
        <>
          <div style={{ marginTop: 10 }}><Field label="豆种（选填）" options={optionPairs('varietal')} value={form.varietal} onChange={(v) => set('varietal', v)} /></div>
          <div style={{ marginTop: 10 }}><Field label="产地" value={form.origin} onChange={(v) => set('origin', v)} /></div>
        </>
      )}
      {error && <div className="error" style={{ marginTop: 10 }}>{error}</div>}
    </Modal>
    {cropSrc && <ImageCropper src={cropSrc}
      onCancel={() => { URL.revokeObjectURL(cropSrc); setCropSrc('') }}
      onConfirm={confirmCrop} />}
    </>
  )
}

import React, { useEffect, useState } from 'react'
import { api } from '../api'
import { Field, Modal, Empty, RoastBadge, optionLabel, optionPairs, optionDefault, fmtNum } from '../components'
import { BeanModal, imageUrl } from './Beans'

export function BeanDetailPage({ beanId, onBack, onNewRecord }) {
  const [data, setData] = useState(null)
  const [batchInfos, setBatchInfos] = useState({})
  const [totalShots, setTotalShots] = useState(0)
  const [showBatch, setShowBatch] = useState(false)
  const [editingBatch, setEditingBatch] = useState(null)
  const [showEditBean, setShowEditBean] = useState(false)
  const [channels, setChannels] = useState([])
  const [roasters, setRoasters] = useState([])
  const [varietals, setVarietals] = useState([])
  const [processMethods, setProcessMethods] = useState([])

  const load = async () => {
    const [d, ch, r, v, p] = await Promise.all([
      api.get(`/api/beans/${beanId}`), api.get('/api/meta/purchase-channels'),
      api.get('/api/meta/roasters'), api.get('/api/meta/varietals'), api.get('/api/meta/process-methods'),
    ])
    setData(d); setChannels(ch); setRoasters(r); setVarietals(v); setProcessMethods(p)
    const infos = {}
    let shots = 0
    for (const b of d.batches) {
      infos[b.id] = await api.get(`/api/batches/${b.id}/info`)
      shots += infos[b.id].actualShots
    }
    setBatchInfos(infos); setTotalShots(shots)
  }
  useEffect(() => { load() }, [beanId])

  if (!data) return <Empty text="加载中..." />
  const bean = data.bean

  return (
    <>
      <div className="card">
        {bean.imagePath && <img className="bean-img" src={imageUrl(bean.imagePath)} alt="" />}
        <div className="row-between">
          <div>
            <div className="row" style={{ gap: 8 }}>
              <span className="bold" style={{ fontSize: 17 }}>{bean.name}</span>
              <RoastBadge level={bean.roastLevel} />
            </div>
            <div className="muted" style={{ marginTop: 4 }}>{bean.roaster || '未填写'}{!bean.isBlend && bean.processMethod ? ` · ${bean.processMethod}` : ''}{bean.isBlend ? ' · 拼配' : ''}{bean.varietal ? ` · ${bean.varietal}` : ''}</div>
            {bean.origin && <div className="muted small">{bean.origin}</div>}
          </div>
          <button className="btn btn-sm btn-outline" onClick={() => setShowEditBean(true)}>编辑</button>
        </div>
        {!!bean.isBlend && data.components.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div className="bold small">组成豆</div>
            {data.components.map((c, i) => (
              <div key={i} className="muted small">· {[c.origin, c.varietal, c.processMethod, optionLabel('roastLevel', c.roastLevel)].filter(Boolean).join(' · ')}</div>
            ))}
          </div>
        )}
        {totalShots > 0 && <div className="bold" style={{ marginTop: 12, color: 'var(--primary)' }}>累计萃取：{totalShots} 份</div>}
      </div>

      <div className="title">批次</div>
      <div className="batch-grid">
        {data.batches.length === 0 ? <Empty text="还没有批次" /> : data.batches.map((b) => {
          const info = batchInfos[b.id]
          return (
            <div key={b.id} className="card">
              <div className="row-between">
                <span className="row" style={{ gap: 8 }}>
                  <span className="bold">烘焙于 {new Date(b.roastDate).toLocaleDateString('zh-CN')}</span>
                  <RoastBadge level={bean.roastLevel} />
                </span>
                <span>
                  <button className="btn btn-sm btn-outline" onClick={() => { setEditingBatch(b); setShowBatch(true) }}>编辑</button>
                  {' '}
                  <button className="btn btn-sm btn-danger" onClick={async () => { if (confirm('确定删除该批次及其所有记录？')) { await api.delete(`/api/batches/${b.id}`); load() } }}>删除</button>
                </span>
              </div>
              {info && <>
                <div className="muted" style={{ marginTop: 6 }}>烘焙后 {info.ageDays} 天 · {info.statusLabel}</div>
                <div className="muted">剩余 {fmtNum(b.remainingGrams)}g / {fmtNum(b.initialGrams)}g</div>
                {b.purchaseChannel && <div className="muted small">购买渠道：{b.purchaseChannel}</div>}
                {!info.isFinished ? <>
                  {info.estimatedCups > 0 && <div className="muted">约 {info.estimatedCups} 杯（{info.estimateBasis}）</div>}
                  <button className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => onNewRecord(b.id)}>记录萃取</button>
                </> : <div className="bold small" style={{ color: 'var(--primary)', marginTop: 6 }}>实际萃取 {info.actualShots} 份</div>}
              </>}
            </div>
          )
        })}
      </div>
      <button className="fab" onClick={() => { setEditingBatch(null); setShowBatch(true) }}>＋</button>

      {showBatch && (
        <BatchModal batch={editingBatch} beanId={beanId} channels={channels} batches={data.batches}
          onClose={() => setShowBatch(false)} onSaved={async () => { setShowBatch(false); await load() }} />
      )}
      {showEditBean && (
        <BeanModal bean={{ ...bean, components: data.components }} roasters={roasters} varietals={varietals} processMethods={processMethods}
          roastOptions={optionPairs('roastLevel')}
          onClose={() => setShowEditBean(false)} onSaved={async () => { setShowEditBean(false); await load() }} />
      )}
    </>
  )
}

function BatchModal({ batch, beanId, channels, batches = [], onClose, onSaved }) {
  const previous = batches.filter((b) => b.id !== batch?.id).sort((a, b) => b.roastDate - a.roastDate)[0]
  const [form, setForm] = useState({
    roastDate: batch?.roastDate || Date.now(),
    initialGrams: fmtNum(batch?.initialGrams ?? previous?.initialGrams ?? 200),
    purchaseChannel: batch?.purchaseChannel || optionDefault('purchaseChannel'),
    purchasePrice: batch?.purchasePrice || 0,
    pricePerGram: batch?.pricePerGram || 0,
  })
  const [error, setError] = useState('')
  const save = async () => {
    const grams = Number(form.initialGrams)
    if (!grams || grams <= 0) { setError('克数无效'); return }
    const payload = { beanId, roastDate: form.roastDate, initialGrams: grams, purchaseChannel: form.purchaseChannel,
      purchasePrice: Number(form.purchasePrice) || 0, pricePerGram: Number(form.pricePerGram) || 0 }
    if (batch?.id) await api.put(`/api/batches/${batch.id}`, payload)
    else await api.post('/api/batches', payload)
    onSaved()
  }
  return (
    <Modal title={batch ? '编辑批次' : '新增批次'} onClose={onClose}
      actions={<><button className="btn btn-outline" onClick={onClose}>取消</button><button className="btn" onClick={save}>保存</button></>}>
      <div className="field" style={{ marginBottom: 10 }}>
        <label className="required">烘焙日期</label>
        <input type="date" value={new Date(form.roastDate).toISOString().slice(0, 10)}
          onChange={(e) => setForm({ ...form, roastDate: new Date(`${e.target.value}T12:00:00`).getTime() })} />
      </div>
      <Field label="初始克数 (g)" required type="number" value={form.initialGrams} onChange={(v) => setForm({ ...form, initialGrams: v })} />
      <div style={{ marginTop: 10 }}><Field label="购买渠道（选填）" options={optionPairs('purchaseChannel')} value={form.purchaseChannel} onChange={(v) => setForm({ ...form, purchaseChannel: v })} /></div>
      <div className="field-row" style={{ marginTop: 10 }}>
        <Field label="购入总价 ¥" type="number" value={form.purchasePrice} onChange={(v) => setForm({ ...form, purchasePrice: v })} />
        <Field label="直接填克价 ¥/g（优先）" type="number" step="0.001" value={form.pricePerGram} onChange={(v) => setForm({ ...form, pricePerGram: v })} />
      </div>
      <div className="muted small" style={{ marginTop: 6 }}>克价留空时按购入总价 ÷ 初始克数自动计算。</div>
      {error && <div className="error" style={{ marginTop: 10 }}>{error}</div>}
    </Modal>
  )
}

import React, { useEffect, useRef, useState } from 'react'

const VIEW = 300
const OUT = 640

export function ImageCropper({ src, onCancel, onConfirm }) {
  const [img, setImg] = useState(null)
  const [crop, setCrop] = useState({ x: 0, y: 0, w: 300, h: 300 })
  const drag = useRef(null)
  const stateRef = useRef({})

  useEffect(() => {
    const image = new Image()
    image.onload = () => {
      const w = image.naturalWidth, h = image.naturalHeight
      const k = Math.min(VIEW / w, VIEW / h)
      setImg({ el: image, w, h, k, ox: (VIEW - w * k) / 2, oy: (VIEW - h * k) / 2 })
      setCrop({ x: 0, y: 0, w, h })
    }
    image.src = src
    return () => { image.onload = null }
  }, [src])

  stateRef.current = { img, crop }

  const clampVisible = (im, c) => {
    const k = im.k
    const sx = im.ox + c.x * k, sy = im.oy + c.y * k
    const sw = c.w * k, sh = c.h * k
    let { x, y, w, h } = c
    if (sx > VIEW - 24) x -= (sx - (VIEW - 24)) / k
    if (sx + sw < 24) x += (24 - (sx + sw)) / k
    if (sy > VIEW - 24) y -= (sy - (VIEW - 24)) / k
    if (sy + sh < 24) y += (24 - (sy + sh)) / k
    return { x, y, w, h }
  }

  const onPointerDown = (e) => {
    if (!img) return
    const rect = e.currentTarget.getBoundingClientRect()
    const px = (e.clientX - rect.left) * (VIEW / rect.width)
    const py = (e.clientY - rect.top) * (VIEW / rect.height)
    const left = img.ox + crop.x * img.k, top = img.oy + crop.y * img.k
    const right = left + crop.w * img.k, bottom = top + crop.h * img.k
    const mx = (left + right) / 2, my = (top + bottom) / 2
    const hit = 14
    let mode = 'move'
    if (Math.abs(px - left) <= hit && Math.abs(py - top) <= hit) mode = 'nw'
    else if (Math.abs(px - right) <= hit && Math.abs(py - top) <= hit) mode = 'ne'
    else if (Math.abs(px - left) <= hit && Math.abs(py - bottom) <= hit) mode = 'sw'
    else if (Math.abs(px - right) <= hit && Math.abs(py - bottom) <= hit) mode = 'se'
    else if (Math.abs(px - mx) <= hit && Math.abs(py - top) <= hit) mode = 'n'
    else if (Math.abs(px - mx) <= hit && Math.abs(py - bottom) <= hit) mode = 's'
    else if (Math.abs(px - left) <= hit && Math.abs(py - my) <= hit) mode = 'w'
    else if (Math.abs(px - right) <= hit && Math.abs(py - my) <= hit) mode = 'e'
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode, sx: px, sy: py, start: { ...crop } }
  }

  const onPointerMove = (e) => {
    if (!drag.current || !img) return
    const rect = e.currentTarget.getBoundingClientRect()
    const px = (e.clientX - rect.left) * (VIEW / rect.width)
    const py = (e.clientY - rect.top) * (VIEW / rect.height)
    const { mode, sx, sy, start } = drag.current
    const dx = (px - sx) / img.k, dy = (py - sy) / img.k
    const min = 20 / img.k
    let { x, y, w, h } = start
    if (mode === 'move') {
      x += dx
      y += dy
    } else {
      if (mode.includes('w')) { x += dx; w -= dx }
      if (mode.includes('e')) { w += dx }
      if (mode.includes('n')) { y += dy; h -= dy }
      if (mode.includes('s')) { h += dy }
      if (w < min) { if (mode.includes('w')) x -= min - w; w = min }
      if (h < min) { if (mode.includes('n')) y -= min - h; h = min }
    }
    setCrop(clampVisible(img, { x, y, w, h }))
  }
  const onPointerUp = () => { drag.current = null }

  const confirm = () => {
    const { img, crop } = stateRef.current
    if (!img) return
    const scale = OUT / Math.max(crop.w, crop.h)
    const outW = Math.max(1, Math.round(crop.w * scale))
    const outH = Math.max(1, Math.round(crop.h * scale))
    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, outW, outH)
    ctx.drawImage(img.el, -crop.x * scale, -crop.y * scale, img.w * scale, img.h * scale)
    canvas.toBlob((blob) => {
      if (!blob) return
      onConfirm(new File([blob], 'bean.jpg', { type: 'image/jpeg' }))
    }, 'image/jpeg', 0.92)
  }

  const box = img ? {
    left: img.ox + crop.x * img.k, top: img.oy + crop.y * img.k,
    width: crop.w * img.k, height: crop.h * img.k,
  } : null

  return (
    <div className="crop-overlay">
      <div className="crop-box">
        <div className="bold" style={{ marginBottom: 10 }}>裁剪图片</div>
        <div className="muted small" style={{ marginBottom: 10 }}>
          拖动方框调整位置，拖动四角或四边自由改变大小与比例；超出图片的部分填白色
        </div>
        <div className="crop-viewport"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          {img && <img src={src} alt="" draggable={false}
            style={{
              position: 'absolute', left: img.ox, top: img.oy, maxWidth: 'none', userSelect: 'none',
              width: img.w * img.k, height: img.h * img.k,
            }} />}
          {box && <div className="crop-frame" style={box}>
            <span className="crop-handle nw" /><span className="crop-handle n" /><span className="crop-handle ne" />
            <span className="crop-handle w" /><span className="crop-handle e" />
            <span className="crop-handle sw" /><span className="crop-handle s" /><span className="crop-handle se" />
          </div>}
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button className="btn btn-outline" onClick={onCancel}>取消</button>
          <button className="btn" onClick={confirm} disabled={!img}>确定</button>
        </div>
      </div>
    </div>
  )
}

export async function openWindowPreview(call) {
  const zh = document.documentElement.lang.startsWith('zh')
  const t = (cn, en) => (zh ? cn : en)
  const dialog = document.createElement('dialog')
  dialog.id = 'windowPreview'
  dialog.style.cssText = 'width:min(90vw,850px);border:1px solid #b7c6d0;border-radius:18px;padding:20px;color:#183443'
  const request = (action, data) => call('windowShare', { action, ...data })
  const { windows, model } = await request('list')
  const add = (tag, text) => {
    const element = document.createElement(tag)
    element.textContent = text || ''
    dialog.append(element)
    return element
  }
  const close = add('button', t('关闭共享', 'Close'))
  close.style.float = 'right'
  close.onclick = () => dialog.close()
  add('strong', t('只读窗口问答 · ', 'Read-only window · ') + model)
  add(
    'p',
    t(
      '拖动遮挡敏感内容。刷新会清除遮挡。仅在确认后发送预览图和问题。',
      'Drag to mask. Refresh removes masks. Only the preview and question are sent on confirmation.',
    ),
  )
  const select = add('select')
  select.style.maxWidth = '60%'
  for (const item of windows) select.add(new Option(item.name, item.id))
  const refresh = add('button', t('获取预览', 'Preview'))
  const image = add('img')
  image.style.cssText =
    'display:block;max-width:100%;max-height:47vh;margin:12px auto;cursor:crosshair;touch-action:none'
  image.draggable = false
  const input = add('input')
  input.maxLength = 2000
  input.placeholder = t('关于这个窗口的问题', 'Ask about this window')
  input.style.width = '60%'
  const send = add('button', t('确认发送此图', 'Send this preview'))
  const status = add('p', windows.length ? '' : t('没有可用窗口', 'No windows available'))
  status.setAttribute('role', 'status')
  status.style.userSelect = 'text'
  let version, start
  send.disabled = true
  refresh.disabled = !windows.length
  async function run(action, data = {}) {
    if (refresh.disabled) return
    start = null
    send.disabled = refresh.disabled = select.disabled = true
    status.textContent = '…'
    try {
      const result = await request(action, {
        id: select.value,
        version,
        ...data,
      })
      if (!dialog.open) return
      if (result.frame) {
        version = null
        image.src = result.frame
        await image.decode()
        version = result.revision
        refresh.textContent = t('刷新并清除遮挡', 'Refresh and clear masks')
      }
      status.textContent = result.answer || ''
    } catch (error) {
      version = null
      image.removeAttribute('src')
      status.textContent = error.message
    } finally {
      refresh.disabled = false
      send.disabled = !version
    }
  }
  refresh.onclick = () => run('capture')
  send.onclick = () => run('ask', { question: input.value })
  function point(event) {
    const r = image.getBoundingClientRect()
    const clamp = (n) => Math.min(1, Math.max(0, n))
    return [clamp((event.clientX - r.left) / r.width), clamp((event.clientY - r.top) / r.height)]
  }
  image.onpointerdown = (event) => {
    if (!version || refresh.disabled) return
    image.setPointerCapture(event.pointerId)
    start = point(event)
  }
  image.onpointercancel = () => {
    start = null
  }
  image.onpointerup = (event) => {
    if (!start) return
    const [x, y] = point(event)
    const [a, b] = start
    run('mask', {
      rect: {
        x: Math.min(a, x),
        y: Math.min(b, y),
        right: Math.max(a, x),
        bottom: Math.max(b, y),
      },
    })
  }
  dialog.onclose = () => {
    dialog.remove()
    void request('close')
  }
  document.body.append(dialog)
  dialog.showModal()
}

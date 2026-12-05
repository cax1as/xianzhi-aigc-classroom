import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertCircle, Camera, ChefHat, Check, Image, Leaf, LoaderCircle, PackageOpen, Plus, ScanLine, Sparkles, Trash2, UploadCloud } from 'lucide-react';
import { Home } from './home.jsx';
import pantryPhoto from './art/pantry.webp';
import tablePhoto from './art/table.webp';
import intakePhoto from './art/intake.webp';
import './theme.css';

const pages = [
  ['home', '首页'], ['intake', '拍照入库'], ['stock', '我的库存'], ['recipes', 'AI 菜谱'],
];

const modes = [
  ['creative', '模糊匹配（灵感模式）', '以库存为主，可加入少量辅助配菜'],
  ['strict', '严格匹配（生存模式）', '只用库存食材和基础调料'],
  ['simple', '极速模式（简单快速）', '利用现有食材，尽量减少步骤和耗时'],
];

async function readResponse(response, binary = false) {
  if (response.ok) return binary ? response.blob() : response.json();
  const body = await response.json().catch(() => ({}));
  const error = new Error(body.error || '暂时无法完成此操作，请稍后再试。');
  error.status = response.status;
  throw error;
}

async function request(session, url, { method = 'GET', json, body, signal, binary = false } = {}) {
  const headers = { 'X-Xianzhi-Session': session };
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (body?.type) {
    headers['Content-Type'] = body.type;
  }
  return readResponse(await fetch(url, { method, headers, body, signal }), binary);
}

function Status({ message, error = false }) {
  if (!message) return null;
  const Icon = error ? AlertCircle : Check;
  return <div className={`status ${error ? 'status-error' : ''}`} role={error ? 'alert' : 'status'}><Icon size={18} />{message}</div>;
}

function Busy({ children }) {
  return <><LoaderCircle className="spin" size={18} />{children}</>;
}

function Empty({ go, message }) {
  return <div className="empty panel">
    <div className="empty-icon"><PackageOpen size={31} strokeWidth={1.5} /></div>
    <h3>冰箱清单是空的</h3><p>{message}</p>
    <button className="button primary" onClick={() => go('intake')}><Camera size={18} />录入食材</button>
  </div>;
}

function PageTitle({ title, description, icon: Icon }) {
  return <div className="page-title">
    <div className="page-icon"><Icon size={25} strokeWidth={1.7} /></div>
    <h1>{title}</h1><p>{description}</p>
  </div>;
}

const splitNames = text => text.split(/[,，、;；\n]+/).map(name => name.trim()).filter(Boolean);

function Intake({ session, inventory, aiEnabled, saveInventory, go }) {
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState('');
  const [draft, setDraft] = useState('');
  const [restocked, setRestocked] = useState([]);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef(null);
  const names = [...new Set(splitNames(draft))];
  const overlapping = inventory.filter(item => names.includes(item.name));
  const missing = inventory.filter(item => !names.includes(item.name));
  const added = names.filter(name => !inventory.some(item => item.name === name));

  function editDraft(value) {
    setDraft(value);
    setRestocked(previous => previous.filter(name => splitNames(value).includes(name)));
    setReviewing(true);
    setSaved(false);
  }

  useEffect(() => {
    if (!photo) { setPreview(''); return undefined; }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function takePhoto(file) {
    if (!file || busy) return;
    setError('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('请选择 JPG、PNG 或 WebP 照片。');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('照片超过 5 MB，请选一张较小的图片。');
      return;
    }
    setSaved(false);
    setDraft(''); setRestocked([]); setReviewing(false);
    setPhoto(file);
  }

  async function identify() {
    setBusy('vision'); setError(''); setSaved(false);
    try {
      const result = await request(session, '/api/recognize', { method: 'POST', body: photo });
      editDraft(result.names.join('、'));
      setRestocked([]);
      if (!result.names.length) setError('这张照片里没有识别到食材，可以换张照片或手动添加。');
    } catch (err) { setError(err.message); }
    finally { setBusy(''); }
  }

  async function save() {
    if (!names.length) return;
    setBusy('save'); setError('');
    try {
      await saveInventory(names, overlapping.filter(item => !restocked.includes(item.name)).map(item => item.name));
      setDraft(names.join('、')); setRestocked([]); setReviewing(false); setSaved(true);
    } catch (err) {
      if (err.status === 409) setRestocked([]);
      setError(err.message);
    }
    finally { setBusy(''); }
  }

  return <main className="inner intake-page page-enter">
    <PageTitle title="拍照入库" description="上传一张冰箱或食材照片，识别后核对清单。" icon={Camera} />
    <Status message={error} error />
    <div className="intake-grid">
      <section className="panel intake-panel intake-upload">
        <h2>识别照片</h2>
        {aiEnabled ? <>
          <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" aria-label="上传食材照片" hidden onChange={event => { takePhoto(event.target.files[0]); event.target.value = ''; }} />
          <button className={`dropzone ${dragging ? 'dragging' : ''} ${preview ? 'has-preview' : ''}`} disabled={!!busy} onClick={() => fileInput.current.click()}
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => { event.preventDefault(); setDragging(false); takePhoto(event.dataTransfer.files[0]); }}>
            {preview ? <><img src={preview} alt="待识别的食材照片" /><span className="replace-photo">更换照片</span>{busy === 'vision' && <span className="scan-overlay" aria-hidden="true" />}</> : <>
              <img className="upload-example" src={intakePhoto} alt="" />
              <span className="upload-icon"><UploadCloud size={28} strokeWidth={1.7} /></span>
              <strong>选择或拖入照片</strong><small>JPG、PNG、WebP，最大 5 MB</small>
            </>}
          </button>
          <button className="button primary fill" disabled={!photo || !!busy} onClick={identify}>{busy === 'vision' ? <Busy>正在识别</Busy> : <><ScanLine size={19} />提取食材</>}</button>
        </> : <p className="muted">配置智谱 API Key 后可识别照片。现在也能手动录入食材。</p>}
      </section>
      <section className="panel intake-panel intake-checklist">
        <h2>核对食材</h2>
        <p className="muted" id="inventory-review-help">可以直接改正名称、删除误认或补上遗漏，用逗号或换行分隔。确认后按这份清单更新库存。</p>
        <label className="field-label" htmlFor="ingredient-entry">本次食材清单</label>
        <textarea id="ingredient-entry" aria-describedby="inventory-review-help" rows={2} disabled={!!busy} value={draft}
          placeholder="番茄、鸡蛋、青椒" onChange={event => editDraft(event.target.value)} />
        {!reviewing && !saved && inventory.length > 0 && <p className="muted">已有库存：{inventory.map(item => item.name).join('、')}</p>}
        {reviewing && <div className="intake-comparison">
          {added.length > 0 && <p><strong>新增入库</strong>　{added.join('、')}</p>}
          {overlapping.map(item => <fieldset className="freshness-choice" key={item.name} disabled={!!busy}>
            <legend>{item.name} · 与库存重合</legend>
            <small>原入库时间 {item.date} · 预估鲜度 {item.score} 分</small>
            <label><input type="radio" name={`fresh-${item.id}`} checked={!restocked.includes(item.name)}
              onChange={() => setRestocked(previous => previous.filter(name => name !== item.name))} />之前剩下的（沿用旧鲜度）</label>
            <label><input type="radio" name={`fresh-${item.id}`} checked={restocked.includes(item.name)}
              onChange={() => setRestocked(previous => [...previous, item.name])} />刚买补货的（重置鲜度）</label>
          </fieldset>)}
          {missing.length > 0 && <div><strong>本次未列入</strong><p className="muted">若是漏识别，点食材补回；其余将在确认时移出库存。</p>
            <div className="restore-items">{missing.map(item => <button type="button" key={item.name} disabled={!!busy}
              aria-label={`补回${item.name}`} onClick={() => editDraft([...names, item.name].join('、'))}><Plus size={14} />{item.name}</button>)}</div>
          </div>}
        </div>}
        <Status message={saved ? '已保存最新库存。' : ''} />
        <div className="actions intake-actions">
          <button className="button primary" onClick={save} disabled={!names.length || !!busy || saved}>{busy === 'save' ? <Busy>保存中</Busy> : <><Check size={19} />确认入库</>}</button>
          {saved && <button className="button quiet" onClick={() => go('recipes')}><ChefHat size={18} />生成菜谱</button>}
        </div>
      </section>
    </div>
  </main>;
}

function Stock({ inventory, saveInventory, go, classroom }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const useSoon = inventory.filter(item => item.score < 50).length;
  async function clear() {
    setBusy(true); setError('');
    try { await saveInventory([], []); setConfirm(false); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <main className="inner stock-page page-enter">
    <PageTitle title="我的库存" description={`鲜度按入库时间估算。${classroom ? '本次体验的清单在刷新后会清空。' : ''}`} icon={PackageOpen} />
    <Status message={error} error />
    <div className="pantry-grid">
      <aside className="pantry-art">
        <img src={pantryPhoto} alt="" />
        {useSoon > 0 && <div className="pantry-caption"><strong>{useSoon} 项</strong><span>建议优先食用</span></div>}
      </aside>
      <div className="pantry-content">
        {!inventory.length ? <Empty go={go} message="添加食材后，这里会显示库存和预估鲜度。" /> : <>
          <section className="panel inventory-panel">
            <div className="panel-heading"><h2>食材清单</h2><span className="quantity">{inventory.length} 项</span></div>
            {inventory.map(item => {
              const label = item.score >= 80 ? '非常新鲜' : item.score >= 50 ? '状态一般' : '建议尽快食用';
              const level = item.score >= 80 ? 'fresh' : item.score >= 50 ? 'fair' : 'low';
              return <div className="stock-row" key={item.id}>
                <div><strong>{item.name}</strong><small>入库 {item.date}</small></div>
                <div className="freshness">
                  <div><span className={`fresh-label ${level}`}>{label}</span><strong>{item.score} 分</strong></div>
                  <div className="track" role="meter" aria-label={`${item.name}的预估鲜度`} aria-valuenow={item.score} aria-valuemin={0} aria-valuemax={100}><span className={level} style={{ width: `${item.score}%` }} /></div>
                </div>
              </div>;
            })}
          </section>
          <div className="actions inventory-actions">
            <button className="button primary" onClick={() => go('recipes')}><ChefHat size={19} />用这些食材生成菜谱</button>
            {confirm ? <><button className="button danger" onClick={clear} disabled={busy}>确认清空</button><button className="button quiet" onClick={() => setConfirm(false)}>取消</button></> : <button className="button quiet" onClick={() => setConfirm(true)}><Trash2 size={17} />清空库存</button>}
          </div>
        </>}
      </div>
    </div>
  </main>;
}

function Recipes({ inventory, aiEnabled, go, recipes, images, makeRecipes, makeImage, progress, error }) {
  const [mode, setMode] = useState('creative');
  const [preference, setPreference] = useState('');
  const [selected, setSelected] = useState(0);
  const recipe = recipes[selected] || recipes[0];
  const visibleImage = recipe && images[recipe.id];
  const steps = recipe?.steps.flatMap(step => step.split(/(?:^|[；;]\s*)[0-9０-９]{1,2}[.．、)）](?![0-9０-９])\s*/u)
    .map(part => part.trim()).filter(Boolean));
  return <main className="inner recipes-page page-enter">
    <Status message={error} error />
    <div className="recipe-workbench">
      <div className="recipe-table">
        <img src={tablePhoto} alt="" />
        <PageTitle title="AI 菜谱" description="根据库存和口味推荐菜谱，先为第一道菜配图。" icon={ChefHat} />
      </div>
      {!inventory.length ? <Empty go={go} message="先录入食材，AI 就能按你的清单推荐菜谱。" /> :
        <form className="panel recipe-form" onSubmit={event => { event.preventDefault(); setSelected(0); makeRecipes(mode, preference); }}>
          <h2>今晚想怎么吃？</h2>
          <div className="ingredient-list" aria-label="当前库存">{inventory.map(item => <span className="ingredient-chip" key={item.id}>{item.name}</span>)}</div>
          <fieldset><legend>推荐方式</legend><div className="mode-options">
            {modes.map(([id, name, description]) => <label className={`mode ${id === mode ? 'active' : ''}`} key={id}>
              <input type="radio" name="recipe-mode" value={id} checked={mode === id} onChange={() => setMode(id)} /><span><strong>{name}</strong><small>{description}</small></span>
            </label>)}
          </div></fieldset>
          <label className="field-label" htmlFor="preference">口味或时间要求（选填）</label>
          <input id="preference" value={preference} maxLength={160} placeholder="少油，15 分钟内，想吃酸辣口" onChange={event => setPreference(event.target.value)} />
          {!aiEnabled && <p className="muted">配置智谱 API Key 后可使用菜谱生成。</p>}
          <button className="button primary" type="submit" disabled={progress !== null || !aiEnabled}>{progress ? <Busy>生成中</Busy> : <><Sparkles size={19} />生成菜谱和配图</>}</button>
          {progress && <div className="recipe-progress" role="status">
            <p>{progress === 'image' ? '正在生成第一道菜的配图。' : '正在整理菜谱。'}</p>
            <progress aria-label="菜谱生成进度" />
          </div>}
        </form>}
    </div>
    {recipe && <section className="results" aria-label="AI 生成的菜谱">
      <div className="panel-heading"><h2>为你推荐</h2><span className="quantity">{recipes.length} 道</span></div>
      <div className="recipe-switch" aria-label="选择菜谱">
        {recipes.map((item, i) => <button className={item.id === recipe.id ? 'active' : ''} aria-pressed={item.id === recipe.id} key={item.id} onClick={() => setSelected(i)}>{item.title}</button>)}
      </div>
      <article className="recipe-detail panel" key={recipe.id}>
        <div className="recipe-art">
          {visibleImage?.url ? <><img src={visibleImage.url} alt={`AI 生成的${recipe.title}配图`} /><span className="image-caption"><Sparkles size={14} />AI 生成配图</span></> : <div className="image-placeholder">
            {visibleImage?.loading ? <><LoaderCircle className="spin" size={30} strokeWidth={1.6} /><p role="status">正在生成配图</p></> : <>
              <Image size={30} strokeWidth={1.5} />
              {visibleImage?.error && <p role="status">{visibleImage.error}</p>}
              <button className="button quiet" onClick={() => makeImage(recipe.id)}>{visibleImage?.error ? '重试配图' : '生成配图'}</button>
            </>}
          </div>}
        </div>
        <div className="recipe-copy">
          <h3>{recipe.title}</h3>{recipe.reason && <p>{recipe.reason}</p>}
          <h4>做法</h4><ol>{steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
        </div>
      </article>
    </section>}
  </main>;
}

function App() {
  const [page, setPage] = useState('home');
  const [session, setSession] = useState(null);
  const [inventory, setInventory] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [images, setImages] = useState({});
  const [recipeProgress, setRecipeProgress] = useState(null);
  const [recipeError, setRecipeError] = useState('');
  const [bootError, setBootError] = useState('');
  const generation = useRef(0);
  const imageRequests = useRef(new Map());
  const objectUrls = useRef(new Set());

  function boot() {
    setBootError('');
    fetch('/api/session', { method: 'POST' }).then(response => readResponse(response)).then(result => {
      setInventory(result.inventory); setSession(result);
    }).catch(() => setBootError('暂时无法连接鲜知 AI。'));
  }

  useEffect(boot, []);

  function go(target) {
    setPage(target);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function resetImages() {
    for (const controller of imageRequests.current.values()) controller.abort();
    imageRequests.current.clear();
    for (const url of objectUrls.current) URL.revokeObjectURL(url);
    objectUrls.current.clear();
    setImages({});
  }

  async function saveInventory(names, keep) {
    let result;
    try {
      result = await request(session.session, '/api/inventory', {
        method: 'PUT', json: { names, keep, expected_ids: inventory.map(item => item.id) },
      });
    } catch (err) {
      if (err.status === 409) {
        const latest = await request(session.session, '/api/inventory');
        setInventory(latest.inventory);
      }
      throw err;
    }
    generation.current += 1;
    setInventory(result.inventory); setRecipes([]); setRecipeError(''); setRecipeProgress(null); resetImages();
  }

  async function makeImage(id, batch = generation.current) {
    if (imageRequests.current.has(id)) return;
    const controller = new AbortController();
    imageRequests.current.set(id, controller);
    setImages(previous => ({ ...previous, [id]: { loading: true } }));
    let url;
    try {
      const image = await request(session.session, `/api/recipes/${id}/image`, { method: 'POST', signal: controller.signal, binary: true });
      if (batch !== generation.current) return;
      url = URL.createObjectURL(image);
      objectUrls.current.add(url);
      const preview = new window.Image();
      preview.src = url;
      await preview.decode().catch(() => { throw new Error('生成的配图无法显示，请重试。'); });
      if (batch !== generation.current) return;
      setImages(previous => ({ ...previous, [id]: { url } }));
    } catch (err) {
      if (url) {
        URL.revokeObjectURL(url);
        objectUrls.current.delete(url);
      }
      if (err.name !== 'AbortError' && batch === generation.current) setImages(previous => ({ ...previous, [id]: { error: err.message } }));
    } finally { imageRequests.current.delete(id); }
  }

  async function makeRecipes(mode, preference) {
    if (recipeProgress) return;
    const batch = ++generation.current;
    resetImages();
    setRecipes([]); setRecipeError(''); setRecipeProgress('recipe');
    try {
      const result = await request(session.session, '/api/recipes', { method: 'POST', json: { mode, preference } });
      if (batch !== generation.current) return;
      const first = result.recipes[0];
      if (first) {
        setRecipeProgress('image');
        await makeImage(first.id, batch);
      }
      if (batch === generation.current) setRecipes(result.recipes);
    } catch (err) { if (batch === generation.current) setRecipeError(err.message); }
    finally { if (batch === generation.current) setRecipeProgress(null); }
  }

  const home = page === 'home';
  return <div className={`site site-${page}`}>
    <a className="skip-link" href="#main-content">跳到主要内容</a>
    <header className="topbar"><div className="shell topbar-content">
      <button className="brand" onClick={() => go('home')} aria-label="鲜知 AI 首页"><Leaf size={25} strokeWidth={2.25} aria-hidden="true" /><span>鲜知 AI</span></button>
      <nav aria-label="主导航">{pages.filter(([id]) => id !== 'home' && (!home || id !== 'intake')).map(([id, label]) => <button key={id} className={page === id ? 'active' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>)}</nav>
    </div></header>
    <div id="main-content" className="site-content" tabIndex={-1}>
      {home && <Home go={go} />}
      {page !== 'home' && !session && <div className="loading"><Busy>连接厨房中</Busy></div>}
      {session && page === 'intake' && <Intake session={session.session} inventory={inventory} aiEnabled={session.ai_enabled} saveInventory={saveInventory} go={go} />}
      {session && page === 'stock' && <Stock inventory={inventory} saveInventory={saveInventory} go={go} classroom={session.classroom} />}
      {session && page === 'recipes' && <Recipes inventory={inventory} aiEnabled={session.ai_enabled} go={go} recipes={recipes} images={images} makeRecipes={makeRecipes} makeImage={makeImage} progress={recipeProgress} error={recipeError} />}
      {bootError && <div className="boot-error"><Status message={bootError} error /><button className="button quiet" onClick={boot}>重新连接</button></div>}
      {!home && session?.classroom && <footer className="footer">课堂体验的库存仅保留在当前会话</footer>}
    </div>
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);

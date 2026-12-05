import asyncio
import base64
from collections import OrderedDict
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from io import BytesIO
import logging
import os
from pathlib import Path
from secrets import token_urlsafe
from time import monotonic
import tomllib
from urllib.parse import urlparse
from uuid import uuid4

import httpx
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
from zhipuai import ZhipuAI

from kitchen import freshness, init_inventory, parse_ingredients, parse_recipes, read_inventory, update_records, write_inventory


ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web" / "dist"
DATABASE = ROOT / "fridge.db"
CLASSROOM = os.getenv("XIANZHI_CLASSROOM_MODE") == "1"
IMAGE_MODEL = "glm-image"
IMAGE_LIMIT = 5 * 1024 * 1024
SESSION_TTL = 3 * 60 * 60
MAX_SESSIONS = 160
LOGGER = logging.getLogger("uvicorn.error")
MODES = {
    "creative": "可以基于现有食材发挥，允许加入少量外部辅助配菜，提供高水平、有创意的做饭思路。",
    "strict": "仅允许使用现有食材和基础调料，严禁加入任何外部食材，目标是清空库存。",
    "simple": "利用现有食材，提供步骤最简、时间最短的烹饪方案，越快越好。",
}


@dataclass
class Visitor:
    seen: float = field(default_factory=monotonic)
    inventory: list = field(default_factory=list)
    recipes: dict = field(default_factory=dict)


def load_key():
    if key := os.getenv("ZHIPU_API_KEY", "").strip():
        return key
    file = Path(os.getenv("XIANZHI_SECRETS_PATH", str(ROOT / ".streamlit" / "secrets.toml")))
    try:
        with file.open("rb") as source:
            return str(tomllib.load(source).get("ZHIPU_API_KEY", "")).strip()
    except FileNotFoundError:
        return ""


@asynccontextmanager
async def lifespan(app):
    app.state.key = load_key()
    app.state.client = ZhipuAI(api_key=app.state.key, max_retries=0, timeout=45.0) if app.state.key else None
    app.state.visitors = OrderedDict()
    app.state.image_slots = asyncio.Semaphore(1)
    app.state.vision_slot = asyncio.Semaphore(1)
    app.state.text_slot = asyncio.Semaphore(1)
    if not CLASSROOM:
        await run_in_threadpool(init_inventory, DATABASE)
    async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=10), follow_redirects=False) as http:
        app.state.http = http
        yield


async def old_inventory(visitor):
    return visitor.inventory if CLASSROOM else await run_in_threadpool(read_inventory, DATABASE)


def with_scores(inventory):
    return [{**item, "score": freshness(item["date"])} for item in inventory]


def visitor_for(request):
    token = request.headers.get("x-xianzhi-session", "")
    visitors = request.app.state.visitors
    visitor = visitors.get(token)
    now = monotonic()
    if visitor is None or now - visitor.seen > SESSION_TTL:
        visitors.pop(token, None)
        raise HTTPException(401, "当前会话已结束，请刷新页面。")
    visitor.seen = now
    visitors.move_to_end(token)
    return visitor


def require_client(request):
    client = request.app.state.client
    if client is None:
        raise HTTPException(503, "请先配置智谱 API Key。")
    return client


async def read_json(request):
    try:
        payload = await request.json()
    except ValueError as exc:
        raise HTTPException(400, "请求内容有误。") from exc
    if not isinstance(payload, dict):
        raise HTTPException(400, "请求内容有误。")
    return payload


async def new_session(request):
    visitors = request.app.state.visitors
    now = monotonic()
    while visitors and (len(visitors) >= MAX_SESSIONS or now - next(iter(visitors.values())).seen > SESSION_TTL):
        visitors.popitem(last=False)
    token = token_urlsafe(24)
    visitor = visitors[token] = Visitor()
    return JSONResponse({
        "session": token, "inventory": with_scores(await old_inventory(visitor)),
        "classroom": CLASSROOM, "ai_enabled": bool(request.app.state.key),
    })


async def inventory_endpoint(request):
    visitor = visitor_for(request)
    if request.method == "GET":
        return JSONResponse({"inventory": with_scores(await old_inventory(visitor))})
    payload = await read_json(request)
    inventory = await old_inventory(visitor)
    names, keep = payload.get("names"), payload.get("keep", [])
    if not isinstance(names, list) or not isinstance(keep, list) or len(names) > 40 or len(keep) > 40:
        raise HTTPException(400, "每次最多保存 40 项食材。")
    if any(not isinstance(name, str) or not name.strip() or len(name.strip()) > 40 for name in [*names, *keep]):
        raise HTTPException(400, "食材名称需要在 1 至 40 字之间。")
    expected = payload.get("expected_ids")
    if expected is not None and (not isinstance(expected, list) or not all(isinstance(i, str) for i in expected)):
        raise HTTPException(400, "库存快照格式有误。")
    observed = {item["id"] for item in inventory}
    conflict = "库存已变化，请按最新清单重新核对后保存。"
    if expected is not None and set(expected) != observed:
        raise HTTPException(409, conflict)
    records = update_records(list(dict.fromkeys(name.strip() for name in names)), set(keep), inventory)
    if CLASSROOM:
        visitor.inventory = records
    else:
        if not await run_in_threadpool(write_inventory, DATABASE, records, observed):
            raise HTTPException(409, conflict)
    visitor.recipes = {}
    return JSONResponse({"inventory": with_scores(records)})


async def model_text(client, lock, model, content, max_tokens):
    async with lock:
        try:
            response = await run_in_threadpool(
                client.chat.completions.create,
                model=model, messages=[{"role": "user", "content": content}], max_tokens=max_tokens,
            )
            text = response.choices[0].message.content
        except Exception as exc:
            status = getattr(exc, "status_code", None)
            message = "智谱模型暂时繁忙，请稍后再试。" if status == 429 else "暂时无法连接智谱，请稍后再试。"
            raise HTTPException(502, message) from exc
    if not text or not text.strip():
        raise HTTPException(502, "模型没有返回可用结果，请再试一次。")
    return text


def validate_photo(data):
    try:
        with Image.open(BytesIO(data)) as photo:
            if photo.format not in {"JPEG", "PNG", "WEBP"} or photo.width * photo.height > 25_000_000:
                raise ValueError
            photo.verify()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise HTTPException(400, "请选择一张有效的 JPG、PNG 或 WebP 照片。") from exc


async def recognize(request):
    visitor_for(request)
    client = require_client(request)
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > IMAGE_LIMIT:
            raise HTTPException(413, "照片超过 5 MB，请选一张较小的图片。")
    await run_in_threadpool(validate_photo, data)
    content = [
        {"type": "text", "text": "从照片中识别可以确认的食材。只输出食材名，用英文逗号分隔。示例：番茄,鸡蛋,青椒。不确定的食材不要猜测。"},
        {"type": "image_url", "image_url": {"url": base64.b64encode(data).decode("ascii")}},
    ]
    text = await model_text(client, request.app.state.vision_slot, "glm-4v-flash", content, 512)
    return JSONResponse({"names": [name for name in parse_ingredients(text) if len(name) <= 40]})


async def recipes_endpoint(request):
    visitor = visitor_for(request)
    client = require_client(request)
    payload = await read_json(request)
    mode, preference = payload.get("mode", "creative"), payload.get("preference", "")
    if not isinstance(mode, str) or mode not in MODES or not isinstance(preference, str) or len(preference) > 160:
        raise HTTPException(400, "请选择一种推荐方式，自定义要求最多 160 字。")
    inventory = await old_inventory(visitor)
    names = [item["name"] for item in inventory]
    if not names:
        raise HTTPException(400, "录入食材后就能生成菜谱。")
    prompt = (
        f"现有食材：{'、'.join(names)}。推荐方式：{MODES[mode]}额外要求：{preference.strip() or '无'}。"
        "给出3道不同的家常菜。每道菜分别用三行输出，格式如下。做法一行内可用数字编号。"
        "\n菜名：菜名\n理由：说明适合当前食材与要求的原因\n做法：做法步骤\n---\n"
        "重复上述格式，每道菜之间单独用一行 --- 分隔。"
    )
    text = await model_text(client, request.app.state.text_slot, "glm-4-flash-250414", prompt, 1500)
    if await old_inventory(visitor) != inventory:
        raise HTTPException(409, "库存刚刚更新，请用新清单重新生成。")
    recipes = [{**recipe, "id": uuid4().hex} for recipe in parse_recipes(text)]
    if not recipes:
        raise HTTPException(502, "菜谱格式异常，请再生成一次。")
    visitor.recipes = {
        recipe["id"]: {"recipe": recipe, "ingredients": names, "task": None, "image": None}
        for recipe in recipes
    }
    return JSONResponse({"recipes": recipes})


def optimize_recipe_image(body):
    with Image.open(BytesIO(body)) as source:
        if source.width * source.height > 16_000_000:
            raise ValueError("Large image")
        image = ImageOps.exif_transpose(source).convert("RGB")
        image.thumbnail((920, 920))
        buffer = BytesIO()
        image.save(buffer, format="WEBP", quality=84)
        return buffer.getvalue()


async def generate_image(app, entry):
    recipe = entry["recipe"]
    wording = recipe["title"] + " ".join(recipe["steps"])
    matching = [name for name in entry["ingredients"] if name in wording]
    ingredients = "，画面中的主要食材为" + "、".join(matching[:8]) if matching else ""
    prompt = (
        f"真实的中式家常菜美食摄影，唯一主菜为《{recipe['title']}》{ingredients}。"
        "干净的餐盘和自然暖色侧光，温暖精致，食物位于画面中部。从 45 度拍摄。"
        "不要额外配菜、拼盘、文字、水印、人物或装饰边框。"
    )
    async with app.state.image_slots:
        http = app.state.http
        result = await http.post(
            "https://open.bigmodel.cn/api/paas/v4/images/generations",
            headers={"Authorization": f"Bearer {app.state.key}"},
            json={"model": IMAGE_MODEL, "size": "1280x896", "prompt": prompt},
        )
        result.raise_for_status()
        url = result.json()["data"][0]["url"]
        parsed = urlparse(url)
        host = parsed.hostname or ""
        if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port not in {None, 443}:
            raise ValueError("Unexpected image delivery URL")
        provider_storage = host.endswith(".ufileos.com") and host.split(".", 1)[0].startswith("maas-watermark-")
        if not provider_storage and not host.endswith((".bigmodel.cn", ".myqcloud.com", ".zhipuai.cn", ".bigmodel.com")):
            raise ValueError("Unexpected image delivery host")
        image = bytearray()
        async with http.stream("GET", url) as response:
            response.raise_for_status()
            async for part in response.aiter_bytes():
                image.extend(part)
                if len(image) > 12 * 1024 * 1024:
                    raise ValueError("Large image")
        entry["image"] = await run_in_threadpool(optimize_recipe_image, image)
        return entry["image"]


async def recipe_image(request):
    visitor = visitor_for(request)
    require_client(request)
    entry = visitor.recipes.get(request.path_params["recipe_id"])
    if entry is None:
        raise HTTPException(404, "这道菜已不在当前会话的菜谱里。")
    if entry["image"] is None:
        if entry["task"] is None or entry["task"].done():
            entry["task"] = asyncio.create_task(generate_image(request.app, entry))
            entry["task"].add_done_callback(lambda task: None if task.cancelled() else task.exception())
        try:
            await asyncio.shield(entry["task"])
        except Exception as exc:
            status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            LOGGER.warning("Recipe image unavailable (%s, upstream status %s)", type(exc).__name__, status)
            message = "生图服务暂时繁忙，可稍后重试。" if status == 429 else "配图生成失败，可稍后重试。"
            raise HTTPException(502, message) from exc
    return Response(entry["image"], media_type="image/webp", headers={"Cache-Control": "private, no-store"})


async def home(_request):
    return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-cache"})


async def health(_request):
    return JSONResponse({"status": "ok"})


async def http_error(_request, exc):
    return JSONResponse({"error": exc.detail}, status_code=exc.status_code)


app = Starlette(
    lifespan=lifespan,
    exception_handlers={HTTPException: http_error},
    routes=[
        Route("/", home), Route("/api/health", health),
        Route("/api/session", new_session, methods=["POST"]),
        Route("/api/inventory", inventory_endpoint, methods=["GET", "PUT"]),
        Route("/api/recognize", recognize, methods=["POST"]),
        Route("/api/recipes", recipes_endpoint, methods=["POST"]),
        Route("/api/recipes/{recipe_id}/image", recipe_image, methods=["POST"]),
        Mount("/assets", StaticFiles(directory=WEB / "assets", check_dir=False)),
    ],
)

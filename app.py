import streamlit as st
import base64
import os
import re
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime
from zhipuai import ZhipuAI

# --- 1. 初始化与配置 ---
st.set_page_config(page_title="鲜知AI - 冰箱管理助手", page_icon="🥬", layout="centered")

api_key = os.environ.get("ZHIPU_API_KEY", "").strip()
if not api_key:
    try:
        api_key = st.secrets.get("ZHIPU_API_KEY", "").strip()
    except FileNotFoundError:
        pass
client = ZhipuAI(api_key=api_key) if api_key else None
classroom_mode = os.environ.get("XIANZHI_CLASSROOM_MODE") == "1"


st.markdown("""
    <style>
    .main {background-color: #f5f7f9;}
    .stButton>button {width: 100%; border-radius: 12px; height: 3.2em; background-color: #4CAF50; color: white; font-weight: bold;}
    .stTextInput>div>div>input {border-radius: 10px;}
    .stProgress > div > div > div > div {background-color: #4CAF50;}
    </style>
    """, unsafe_allow_html=True)


# --- 2. 数据库与算法逻辑 ---
def init_db():
    conn = sqlite3.connect('fridge.db')
    c = conn.cursor()
    c.execute('''CREATE TABLE IF NOT EXISTS inventory
                 (
                     id
                     TEXT
                     PRIMARY
                     KEY,
                     name
                     TEXT,
                     added_date
                     TEXT,
                     expiry
                     TEXT,
                     status
                     TEXT
                 )''')
    conn.commit()
    conn.close()


def get_inventory():
    if classroom_mode:
        return st.session_state.get("inventory", [])
    conn = sqlite3.connect('fridge.db')
    c = conn.cursor()
    c.execute("SELECT * FROM inventory ORDER BY added_date DESC")
    rows = c.fetchall()
    conn.close()
    return [{"id": r[0], "name": r[1], "date": r[2], "expiry": r[3], "status": r[4]} for r in rows]


def replace_inventory(records):
    if classroom_mode:
        st.session_state.inventory = [
            {"id": item_id, "name": name, "date": date, "expiry": expiry, "status": status}
            for item_id, name, date, expiry, status in records
        ]
        return
    with closing(sqlite3.connect("fridge.db")) as conn, conn:
        conn.execute("DELETE FROM inventory")
        conn.executemany("INSERT INTO inventory VALUES (?, ?, ?, ?, ?)", records)


# 纯时间维度的动态新鲜度计算器 (假设默认保鲜期为5天)
def calculate_freshness(added_date_str):
    try:
        added_time = datetime.strptime(added_date_str, "%Y-%m-%d %H:%M")
        delta = datetime.now().replace(second=0, microsecond=0) - added_time
        days_passed = delta.total_seconds() / (24 * 3600)
        score = int(100 - (days_passed / 5) * 100)
        return max(0, min(100, score))  # 控制在 0-100 之间
    except:
        return 100


if not classroom_mode:
    init_db()

# --- 3. 页面导航 ---
st.title("🥬 鲜知 AI")
menu = st.selectbox("功能菜单", ["智能首页", "拍照入库", "我的库存清单", "AI 大厨推荐"])
if classroom_mode:
    st.caption("课堂体验 · 每位访客有自己的库存，刷新页面会清空本次库存。")

# --- 4. 模块逻辑 ---

if menu == "智能首页":
    current_inv = get_inventory()
    st.header("今日冰箱概况")
    col1, col2 = st.columns(2)
    col1.metric("总计食材", f"{len(current_inv)} 件")

    # 动态计算低于 60 分的警告数量
    warning_count = sum(1 for item in current_inv if calculate_freshness(item['date']) < 60)
    col2.metric("临期告警", f"{warning_count} 件")

    st.write("---")
    st.subheader("💡 冰箱小贴士")
    if not current_inv:
        st.write("冰箱空空的，点击左侧【拍照入库】开始管理吧！")
    else:
        st.info("系统正基于入库时间为您自动推算食材新鲜度。")

elif menu == "拍照入库":
    st.header("📷 食材入库")
    if st.session_state.pop("inventory_saved", False):
        st.session_state.pop("ingredient_input", None)
        st.success("已保存最新库存。")

    img_file = None
    if client is None:
        st.info("配置智谱 API Key 后可使用拍照识别。现在可以手动录入食材。")
    else:
        img_file = st.file_uploader("上传冰箱照片", type=['jpg', 'jpeg', 'png'])

    if img_file:
        st.image(img_file, caption="照片预览")

        if st.button("🔍 提取食材 (最新状态)"):
            with st.spinner("AI 正在扫描您的冰箱..."):
                try:
                    base64_image = base64.b64encode(img_file.getvalue()).decode('utf-8')
                    response = client.chat.completions.create(
                        model="glm-4v-flash",
                        max_tokens=512,
                        messages=[{
                            "role": "user",
                            "content": [
                                {"type": "text",
                                 "text": "提取图片中的食材。要求极度严格：绝对不要任何解释前缀！绝对不要用列表横杠！只输出食材名字，全部用英文逗号(,)隔开。示例：玉米,青豆,土豆,肉片"},
                                {"type": "image_url", "image_url": {"url": base64_image}}
                            ]
                        }]
                    )
                    raw_text = response.choices[0].message.content

                    if "：" in raw_text: raw_text = raw_text.split("：")[-1]
                    if ":" in raw_text: raw_text = raw_text.split(":")[-1]
                    cleaned_text = raw_text.replace("-", ",").replace("、", ",").replace("，", ",").replace("\n", ",")
                    final_items = [i.strip() for i in cleaned_text.split(",") if i.strip()]

                    st.session_state.ingredient_input = ",".join(final_items)
                    for key in list(st.session_state):
                        if key.startswith("freshness_choice_"):
                            del st.session_state[key]
                except Exception as e:
                    st.error(f"识别失败：{e}")

    current_inventory = {item["name"]: item for item in get_inventory()}
    if current_inventory:
        st.caption("已有库存：" + "、".join(current_inventory))
    edited_items = st.text_input("核对本次清单：改正名称、删除误认或补上遗漏", key="ingredient_input", placeholder="番茄，鸡蛋，青椒")
    final_items = list(dict.fromkeys(name.strip() for name in re.split(r"[,，、;；\n]+", edited_items) if name.strip()))
    if final_items:
        existing_items = set()
        for name in final_items:
            if name in current_inventory:
                item = current_inventory[name]
                choice = st.radio(
                    f"{name} · 与库存重合（原入库时间 {item['date']}，预估鲜度 {calculate_freshness(item['date'])} 分）",
                    ["之前剩下的（沿用旧鲜度）", "刚买补货的（重置鲜度）"],
                    key=f"freshness_choice_{item['id']}",
                )
                if choice == "之前剩下的（沿用旧鲜度）":
                    existing_items.add(name)
        missing = [name for name in current_inventory if name not in final_items]
        if missing:
            st.caption("本次未列入：" + "、".join(missing) + "。若是遗漏，请补回到清单；其余将在确认时移出库存。")

        if st.button("✅ 确认入库并替换现有清单"):
            now_date = datetime.now().strftime("%Y-%m-%d %H:%M")
            records = [
                (str(uuid.uuid4()), name, current_inventory[name]["date"] if name in existing_items else now_date, "5天", "good")
                for name in final_items
            ]
            replace_inventory(records)
            st.session_state.inventory_saved = True
            st.rerun()

elif menu == "我的库存清单":
    st.header("📦 最新库存与新鲜度")
    current_inv = get_inventory()

    if not current_inv:
        st.write("目前冰箱没有存货。")
    else:
        st.caption("展示当前冰箱里的所有物品")
        for item in current_inv:
            with st.container():
                col_name, col_bar = st.columns([4, 6])

                # 调用函数实时计算分数
                score = calculate_freshness(item['date'])

                if score >= 80:
                    icon, status_txt = "🟢", "非常新鲜"
                elif score >= 50:
                    icon, status_txt = "🟡", "状态一般"
                else:
                    icon, status_txt = "🔴", "建议尽快食用"

                col_name.text(f"{icon} {item['name']}")
                col_name.caption(status_txt)
                with col_bar:
                    st.progress(score / 100.0, text=f"预估鲜度: {score}分")
                st.markdown("<hr style='margin:0.5em 0; opacity:0.2'>", unsafe_allow_html=True)

        if st.button("🗑️ 彻底清空当前库存"):
            replace_inventory([])
            st.rerun()

elif menu == "AI 大厨推荐":
    st.header("🍳 智能大厨")
    current_inv = get_inventory()

    if not current_inv:
        st.warning("冰箱里没有东西，无法出菜谱哦！")
    elif client is None:
        st.info("配置智谱 API Key 后可根据当前库存生成菜谱。")
    else:
        inv_str = "、".join([item['name'] for item in current_inv])
        st.text(f"当前可用食材：{inv_str}")

        st.write("---")
        mode = st.selectbox("推荐模式", ["模糊匹配（灵感模式）", "严格匹配（生存模式）", "极速模式（简单快速）"])
        user_demand = st.text_input("有什么特殊要求？(如：想吃酸辣的、减脂、不用火)")

        if st.button("🪄 生成 3 套推荐方案"):
            with st.spinner("大厨正在构思方案..."):
                mode_prompts = {
                    "模糊匹配（灵感模式）": "可以基于现有食材发挥，允许加入少量外部辅助配菜，提供高水平、有创意的做饭思路。",
                    "严格匹配（生存模式）": "仅允许使用现有食材和基础调料，严禁加入任何外部食材，目标是清空库存。",
                    "极速模式（简单快速）": "利用现有食材，提供步骤最简、时间最短的烹饪方案，越快越好。"
                }
                final_prompt = f"""我的食材：{inv_str}。\n模式要求：{mode_prompts[mode]}。\n用户额外要求：{user_demand if user_demand else "无"}。\n请提供3道不同的菜谱。每道菜请严格按以下格式输出，不要有其他废话：\n菜名：[名字]\n理由：[推荐理由]\n做法：[简述步骤]\n---"""
                try:
                    response = client.chat.completions.create(
                        model="glm-4-flash-250414",
                        messages=[{"role": "user", "content": final_prompt}],
                        max_tokens=1500,
                    )
                    full_text = response.choices[0].message.content
                    recipes = [recipe.strip() for recipe in full_text.split("---") if recipe.strip()]
                    for recipe in recipes[:3]:
                        title = recipe.splitlines()[0].removeprefix("菜名：")
                        with st.expander(f"🍴 {title}"):
                            st.markdown(recipe)
                except Exception as e:
                    st.error(f"生成菜谱出错：{e}")

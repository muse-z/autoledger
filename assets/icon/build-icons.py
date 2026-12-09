"""生成应用图标的 SVG 源文件。改图形后运行：python3 build-icons.py，再用 render-icons.sh 出 PNG。"""
GLYPH = open("glyph.svgfrag").read()
# 单色层：同样的轮廓，线条、硬币缝隙和 ¥ 用遮罩挖空（Android 13+ 主题图标只看不透明度）。
RECEIPT = GLYPH[GLYPH.index("<path"):GLYPH.index("/>") + 2]
MONO = f"""<mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
<rect width="1024" height="1024" fill="#fff"/>
<rect x="386" y="318" width="252" height="34" rx="17" fill="#000"/>
<rect x="386" y="402" width="190" height="34" rx="17" fill="#000"/>
<rect x="386" y="486" width="220" height="34" rx="17" fill="#000"/>
<rect x="386" y="570" width="150" height="34" rx="17" fill="#000"/>
<circle cx="690" cy="676" r="161" fill="#000"/>
</mask>
<mask id="yen" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
<rect width="1024" height="1024" fill="#fff"/>
<path d="M 632 590 L 690 668 L 748 590" fill="none" stroke="#000" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M 690 668 L 690 768" stroke="#000" stroke-width="30" stroke-linecap="round"/>
<path d="M 638 676 L 742 676 M 638 724 L 742 724" stroke="#000" stroke-width="26" stroke-linecap="round"/>
</mask>
<g mask="url(#cut)">{RECEIPT.replace('fill="#ffffff"', 'fill="#000000"')}</g>
<circle cx="690" cy="676" r="139" fill="#000000" mask="url(#yen)"/>"""
DEFS = '''<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fdba74"/><stop offset="0.45" stop-color="#f97316"/><stop offset="1" stop-color="#c2410c"/></linearGradient>
<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#7c2d12" flood-opacity="0.35"/></filter>
<filter id="outer" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000000" flood-opacity="0.28"/></filter>
</defs>'''
# 收据 + 硬币的包围盒中心约在 (581, 520)，平移到画布中心。
CENTER = 'translate(-69 -8)'

def glyph(scale, body=GLYPH, shadow=True):
    inner = f'<g transform="{CENTER}">{body}</g>'
    if shadow:
        inner = f'<g filter="url(#sh)">{inner}</g>'
    return f'<g transform="translate(512 512) scale({scale}) translate(-512 -512)">{inner}</g>'

def svg(size, body):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 1024 1024">{DEFS}{body}</svg>\n'

files = {
    # 满版：iOS / Windows / Linux / Web（系统自己加圆角或遮罩）
    "icon.svg": svg(1024, '<rect width="1024" height="1024" fill="url(#bg)"/>' + glyph(1)),
    # macOS：824 圆角方块，透明画布
    "icon-macos.svg": svg(1024, '<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bg)" filter="url(#outer)"/>' + glyph(0.805)),
    # Android 自适应图标：前景（透明，图形在中间 61% 内）、背景、单色
    "icon-android-fg.svg": svg(432, glyph(0.6)),
    "icon-android-bg.svg": svg(432, '<rect width="1024" height="1024" fill="url(#bg)"/>'),
    "icon-android-mono.svg": svg(432, glyph(0.6, MONO, shadow=False)),
}
for name, text in files.items():
    open(name, "w").write(text)
print("wrote", ", ".join(files))

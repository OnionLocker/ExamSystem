import os
import sys
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether, HRFlowable
)
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

# Register Chinese Font
FONT_PATH = '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf'
pdfmetrics.registerFont(TTFont('Chinese', FONT_PATH))

class NumberedCanvas(canvas.Canvas):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        num_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self.draw_page_decorations(num_pages)
            super().showPage()
        super().save()

    def draw_page_decorations(self, page_count):
        self.saveState()
        self.setFont('Chinese', 8)
        self.setFillColor(colors.HexColor('#64748b'))
        
        # Header (pages > 1)
        if self._pageNumber > 1:
            self.drawString(50, 842 - 32, "广东省考 90+ 进阶方法论 · 执政者与命题人高维思维模型")
            self.setStrokeColor(colors.HexColor('#cbd5e1'))
            self.setLineWidth(0.5)
            self.line(50, 842 - 36, 595 - 50, 842 - 36)
            
        # Footer
        page_str = f"第 {self._pageNumber} 页 / 共 {page_count} 页"
        self.drawRightString(595 - 50, 25, page_str)
        self.drawString(50, 25, "内部备战严训版 · 严禁外传")
        self.setStrokeColor(colors.HexColor('#cbd5e1'))
        self.setLineWidth(0.5)
        self.line(50, 35, 595 - 50, 35)
        
        self.restoreState()

def build_pdf(filename):
    # Tight clean 2-page margins
    doc = SimpleDocTemplate(
        filename,
        pagesize=A4,
        leftMargin=45,
        rightMargin=45,
        topMargin=42,
        bottomMargin=42
    )
    
    styles = getSampleStyleSheet()
    
    title_style = ParagraphStyle(
        'DocTitle',
        fontName='Chinese',
        fontSize=18,
        leading=22,
        textColor=colors.HexColor('#0f172a'),
        alignment=1,
        spaceAfter=6
    )
    
    subtitle_style = ParagraphStyle(
        'DocSubtitle',
        fontName='Chinese',
        fontSize=9.5,
        leading=13,
        textColor=colors.HexColor('#475569'),
        alignment=1,
        spaceAfter=8
    )
    
    h1_style = ParagraphStyle(
        'Heading1_Custom',
        fontName='Chinese',
        fontSize=11.5,
        leading=15,
        textColor=colors.HexColor('#1e3a8a'), # Navy blue
        spaceBefore=7,
        spaceAfter=4,
        keepWithNext=True
    )
    
    h2_style = ParagraphStyle(
        'Heading2_Custom',
        fontName='Chinese',
        fontSize=9.5,
        leading=13,
        textColor=colors.HexColor('#0f766e'), # Teal
        spaceBefore=4,
        spaceAfter=2,
        keepWithNext=True
    )
    
    body_style = ParagraphStyle(
        'Body_Custom',
        fontName='Chinese',
        fontSize=8.5,
        leading=12.5,
        textColor=colors.HexColor('#1e293b'),
        spaceAfter=3
    )
    
    bullet_style = ParagraphStyle(
        'Bullet_Custom',
        fontName='Chinese',
        fontSize=8.5,
        leading=12.5,
        textColor=colors.HexColor('#334155'),
        spaceAfter=2.5,
        leftIndent=10
    )

    box_style = ParagraphStyle(
        'BoxText',
        fontName='Chinese',
        fontSize=8.5,
        leading=12.5,
        textColor=colors.HexColor('#0369a1')
    )

    table_header_style = ParagraphStyle(
        'TableHeader',
        fontName='Chinese',
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#0f172a'),
        alignment=1
    )

    table_cell_style = ParagraphStyle(
        'TableCell',
        fontName='Chinese',
        fontSize=8,
        leading=11,
        textColor=colors.HexColor('#334155')
    )
    
    story = []
    
    # --- PAGE 1 ---
    story.append(Paragraph("广东省考行测 90+ 冲刺必修", subtitle_style))
    story.append(Paragraph("跳出平民视角：从执政者与命题人维度重构公考思维", title_style))
    story.append(Paragraph("—— 破除口语惯性、假大空与大词崇拜的底层方法论", subtitle_style))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor('#1e3a8a'), spaceBefore=2, spaceAfter=8))
    
    # Executive Summary Box
    summary_html = """
    <b>核心要旨：</b>公考行测（言语理解、判断推理）与申论绝非生活语文测试，而是国家公务员录用选拔标准。74% 的考生之所以长期徘徊在平均线，是因为在用“老百姓唠嗑的口语大脑”去审视“国家治理层面的严肃公文”。跳出平民视角，建立<b>行政理性、辩证稳妥、实务闭环</b>三大底层支柱，才能真正实现高维降维打击。
    """
    summary_table = Table([[Paragraph(summary_html, box_style)]], colWidths=[505])
    summary_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#f0f9ff')),
        ('BOX', (0, 0), (-1, -1), 1, colors.HexColor('#bae6fd')),
        ('PADDING', (0, 0), (-1, -1), 6),
    ]))
    story.append(summary_table)
    story.append(Spacer(1, 6))
    
    # Part 1
    story.append(Paragraph("第一支柱：行政理性思维（破除“乌托邦幻想与民粹冲动”）", h1_style))
    story.append(Paragraph("<b>1. 理念本质：</b>老百姓看社会问题，往往是非黑即白的道德宣泄（如“出问题就彻底封杀”、“谁穷谁有理”、“政府应当全包”）。而执政决策者面对的是<b>有限的财政资源、法定的权力边界与复杂的各方利益博弈</b>。", body_style))
    story.append(Paragraph("<b>2. 行测解题实战映射：</b>", h2_style))
    story.append(Paragraph("• <b>秒杀“因噎废食 / 一刀切”的假对策：</b>若题干指出“算法推荐导致信息茧房与大数据杀熟”，干扰项提出“彻底禁止平台采集用户数据”，站在政府视角此举阻碍数字经济发展，直接斩杀；合乎行政理性的对策必然是“健全算法监管规则与数据安全法规”。", bullet_style))
    story.append(Paragraph("• <b>权责对等与专属动宾定桩：</b>政府不得随意干预企业自主经营权，故“替企业拍板”属“越俎代庖”；面对具有市场活力但存在违规风险的平台经济，治理手段恒为“依法<b>规制</b>”，绝非暴力“压制”或计划专营时代的“行政管制”。", bullet_style))
    story.append(Paragraph("<b>3. 申论作答实战映射：</b>", h2_style))
    story.append(Paragraph("• 平民化作答常写“加大思想宣传、提高道德觉悟、严厉处罚违规”，空泛无力；执政者作答必具备闭环要素：<b>牵头监管主体 + 法规制度供给 + 智慧监管与信用分级约束</b>。", bullet_style))
    
    story.append(Spacer(1, 6))
    
    # Part 2
    story.append(Paragraph("第二支柱：辩证稳妥思维（破除“绝对化与悲观情绪”）", h1_style))
    story.append(Paragraph("<b>1. 理念本质：</b>党政公文的核心文风永远是<b>“成绩充分肯定、问题清醒清点、前途光明开阔”</b>。执政报告中绝不会出现任何历史虚无主义或绝望投降情绪，亦绝不会把系统性社会治理降维为单线条决定论。", body_style))
    story.append(Paragraph("<b>2. 行测解题实战映射：</b>", h2_style))
    story.append(Paragraph("• <b>绝对化极值词一票否决：</b>选项中凡出现“必然会导致、唯一决定因素、彻底消除了、全面瘫痪”，99% 属于命题人设计的低级淘汰陷阱，审慎不符直接排除。", bullet_style))
    story.append(Paragraph("• <b>排斥历史虚无与悲观选项：</b>面对非遗衰落、乡村空心化等难题，选项断言“某某事物消亡不可避免”，直接斩杀。公文导向永远是“守正创新、在危机中育新机”（故老字号老手艺是在创新表达中“历久弥新”）。", bullet_style))
    story.append(Paragraph("• <b>时度效的辩证张力：</b>把握“既要……又要……”的中庸治理哲学。既要尽力而为，又要量力而行；既不能一管就死，也不能一放就乱（即“并行不悖”）。", bullet_style))
    story.append(Paragraph("<b>3. 申论作答实战映射：</b>", h2_style))
    story.append(Paragraph("• 大作文切忌单向度赞美或全盘否定。高分论证必具辩证深度：“既要拥抱技术创新之‘变’，让数字要素赋能百业；又要坚守民生底线之‘常’，避免数字鸿沟遗落弱势群体。”", bullet_style))

    story.append(PageBreak()) # Clean page break for Page 2
    
    # --- PAGE 2 ---
    # Part 3
    story.append(Paragraph("第三支柱：实务闭环思维（破除“口号大词与纸上谈兵”）", h1_style))
    story.append(Paragraph("<b>1. 理念本质：</b>体制内施政最忌形式主义与口号主义。一项成熟的政策举措，必须有明确的<b>业务抓手、实施路径与客观落脚点</b>。", body_style))
    story.append(Paragraph("<b>2. 行测解题实战映射：</b>", h2_style))
    story.append(Paragraph("• <b>警惕泛化口号，锁定具体抓手：</b>当题干讲的是“做减法清理 APP”与“改机制重塑流程”两项明确措施时，实操动作必然是“双管齐下”；此时盲目选择宏观大词“统筹兼顾”即属于主谓搭配瘫痪。", bullet_style))
    story.append(Paragraph("• <b>具象隐喻与施政动作精准对齐：</b>命题人设置“没有现成路径自己蹚”时，考查的是开荒辟路的具象画面，必须选“披荆斩棘”；若盲目套用泛化万金油“攻坚克难”，必失考分。", bullet_style))
    story.append(Paragraph("<b>3. 申论作答实战映射：</b>", h2_style))
    story.append(Paragraph("• 材料表述“把废旧校舍改成直播间，把闲置农房改造成研学基地”，平民考生概括为“搞好乡村建设”；高分考生提炼为<b>“盘活存量资产，唤醒沉睡资源”</b>，得分点瞬间全中。", bullet_style))

    story.append(Spacer(1, 6))
    
    # Core Taxonomy Table
    story.append(Paragraph("附表：高频二元成语与动宾搭配实战定桩速查", h1_style))
    
    table_data = [
        [
            Paragraph("<b>考查模块 / 词组</b>", table_header_style),
            Paragraph("<b>语素卡扣与物理模型</b>", table_header_style),
            Paragraph("<b>执政语境标准使用场景</b>", table_header_style)
        ],
        [
            Paragraph("<b>相辅相成</b>", table_cell_style),
            Paragraph("<b>辅</b>（车轮副木），拼图互补，各出一半，缺一不可", table_cell_style),
            Paragraph("网格化（组织支撑）与群众自治（动力认同）协同走实最后一公里", table_cell_style)
        ],
        [
            Paragraph("<b>相得益彰</b>", table_cell_style),
            Paragraph("<b>彰</b>（显明），互促放大，1+1>2，长处更显著", table_cell_style),
            Paragraph("绿水青山与金山银山转化，好风景带来好钱景，双方优势放大", table_cell_style)
        ],
        [
            Paragraph("<b>并行不悖</b>", table_cell_style),
            Paragraph("<b>悖</b>（违背），各行其道，同时实行，互不冲突", table_cell_style),
            Paragraph("加强监管与激发活力非此即彼，两项政策同时并举且不打架", table_cell_style)
        ],
        [
            Paragraph("<b>双管齐下</b>", table_cell_style),
            Paragraph("两支笔同时作画，专指<b>两套手段/抓手</b>同时发力", table_cell_style),
            Paragraph("清理 APP（做减法）与再造流程（改机制）两套抓手同步推进", table_cell_style)
        ],
        [
            Paragraph("<b>盘活存量</b>", table_cell_style),
            Paragraph("清点盘查使之活化，专接闲置、沉睡资源", table_cell_style),
            Paragraph("唤醒闲置校舍、撂荒地等沉睡资产，激活乡村沉淀资金", table_cell_style)
        ],
        [
            Paragraph("<b>依法规制</b>", table_cell_style),
            Paragraph("<b>规</b>（法规制度）+ <b>制</b>（治理约束），制度轨道", table_cell_style),
            Paragraph("针对数字平台、算力垄断与信息收割，健全法律规范轨道", table_cell_style)
        ],
        [
            Paragraph("<b>独具一格</b>", table_cell_style),
            Paragraph("<b>格</b>（风貌、风格、格调），破千篇一律", table_cell_style),
            Paragraph("古村落与特色城镇文旅开发，守住各自文化灵魂与特有风貌", table_cell_style)
        ]
    ]
    
    col_widths = [80, 205, 220]
    tax_table = Table(table_data, colWidths=col_widths, repeatRows=1)
    tax_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#e2e8f0')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#cbd5e1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 5),
    ]))
    story.append(tax_table)
    
    story.append(Spacer(1, 8))
    
    # Practical Action Box
    action_html = """
    <b>考场实战终极口诀（每题下笔前三问）：</b><br/>
    1. <b>问角色：</b>若我是省委政策起草处长，文段语境是规范公文还是口语唠嗑？（过滤生活化与粗暴词）<br/>
    2. <b>问落地：</b>若我是基层落实局长，这个对策在行政现实中是否具备权责与成本可行性？（识破乌托邦假对策）<br/>
    3. <b>问分寸：</b>这个选项是在客观理智地解决矛盾，还是在情绪化宣泄极端结论？（秒杀绝对极值陷阱）
    """
    action_table = Table([[Paragraph(action_html, box_style)]], colWidths=[505])
    action_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#f8fafc')),
        ('BOX', (0, 0), (-1, -1), 1, colors.HexColor('#0284c7')),
        ('PADDING', (0, 0), (-1, -1), 6),
    ]))
    story.append(action_table)

    doc.build(story, canvasmaker=NumberedCanvas)
    print(f"PDF successfully built: {filename}")

if __name__ == '__main__':
    out_dir = '/home/ubuntu/ExamSystem/data/notes'
    os.makedirs(out_dir, exist_ok=True)
    out_pdf = os.path.join(out_dir, '广东省考行测90+思维进阶：执政者与命题人高维视角方法论.pdf')
    build_pdf(out_pdf)

from pathlib import Path
import re, json, html
import pdfplumber
from reportlab.pdfgen import canvas
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.graphics import renderPDF
from reportlab.lib.utils import ImageReader
from PIL import Image
from pypdf import PdfReader

ROOT=Path(r'C:\Users\matio\Desktop\Agent Marketing\OchSushi')
OUT=ROOT/'output/pdf'
OUT.mkdir(parents=True,exist_ok=True)
TMP=ROOT/'tmp/pdfs'
DOWNLOAD=Path(r'C:\Users\matio\Downloads')
SOURCE=DOWNLOAD/'Ulotki składane sushi.pdf'
for name, file in [('Body','arial.ttf'),('Bold','arialbd.ttf'),('Display','georgia.ttf'),('DisplayBold','georgiab.ttf')]:
    pdfmetrics.registerFont(TTFont(name,str(Path('C:/Windows/Fonts')/file)))
pdfmetrics.registerFontFamily('Body',normal='Body',bold='Bold')
INK=colors.HexColor('#342324'); BURG=colors.HexColor('#602B39'); ROSE=colors.HexColor('#B87D87')
CREAM=colors.HexColor('#FCF7F0'); PALE=colors.HexColor('#F1E3DD'); MUTED=colors.HexColor('#775D60')
WHITE=colors.white
W,H=420*mm,297*mm

# Extract each prototype panel independently to preserve the reading order.
src=pdfplumber.open(SOURCE)
page=src.pages[1]
columns=[]
for i in range(3):
    left=page.bbox[0]+i*page.width/3
    right=page.bbox[0]+(i+1)*page.width/3
    t=page.crop((left,page.bbox[1],right,page.bbox[3])).extract_text(x_tolerance=2)
    columns.append(t)
all_items=[]
for col in columns:
    col=re.sub(r'^ZESTAWY[^\n]*\n?', '',col,flags=re.M)
    matches=list(re.finditer(r'^ZESTAW (?:NR|nr|PROMO)[^\n]*',col,re.M))
    for j,m in enumerate(matches):
        desc=col[m.end():matches[j+1].start() if j+1<len(matches) else len(col)]
        desc=' '.join(desc.split()).strip(' ,')
        desc=desc.replace('–','-').replace('avocado','awokado').replace('magno','mango').replace('togarahsi','togarashi')
        desc=re.sub(r',\s*,+',',',desc)
        desc=re.sub(r'\(\s+','(',desc)
        desc=re.sub(r'\s+,',',',desc)
        desc=desc.replace('warzywa-','warzywa -').replace('+warzywa','+ warzywa').replace('-cała','- cała')
        title=m.group().replace('nr','NR')
        n=int(re.search(r'(\d+)\s*szt',title,re.I).group(1))
        name=re.sub(r'\s*-?\s*\d+\s*szt\.?','',title,flags=re.I).strip()
        all_items.append(dict(name=name,count=n,description=desc))
assert len(all_items)==18, len(all_items)
(TMP/'menu-source.json').write_text(json.dumps(all_items,ensure_ascii=False,indent=2),encoding='utf-8')

def rect(x,y,w,h,color):
    c.setFillColor(color); c.rect(x*mm,H-(y+h)*mm,w*mm,h*mm,stroke=0,fill=1)

def line(x,y,x2,y2,color=ROSE,width=.5):
    c.setStrokeColor(color); c.setLineWidth(width); c.line(x*mm,H-y*mm,x2*mm,H-y2*mm)

def text(s,x,y,size=12,font='Body',color=INK):
    c.setFillColor(color); c.setFont(font,size); c.drawString(x*mm,H-y*mm,s)

def paragraph(s,x,y,width,size=11,leading=None,color=INK,font='Body'):
    st=ParagraphStyle('p',fontName=font,fontSize=size,leading=leading or size*1.4,textColor=color,spaceAfter=0)
    p=Paragraph(s,st); pw,ph=p.wrap(width*mm,H)
    p.drawOn(c,x*mm,H-y*mm-ph)
    return ph/mm

def photo(filename,x,y,w,h,anchor=.5):
    path=DOWNLOAD/filename
    im=Image.open(path); iw,ih=im.size
    scale=max(w*mm/iw,h*mm/ih); dw,dh=iw*scale,ih*scale
    c.saveState(); p=c.beginPath(); p.rect(x*mm,H-(y+h)*mm,w*mm,h*mm); c.clipPath(p,stroke=0)
    c.drawImage(str(path),x*mm+(w*mm-dw)/2,H-(y+h)*mm+(h*mm-dh)*anchor,dw,dh)
    c.restoreState()

def qr(x,y,side=32):
    # Four modules of quiet zone are part of the widget.
    q=QrCodeWidget('https://www.ochsushi.pl/',barLevel='M',barBorder=4)
    bounds=q.getBounds(); qw=bounds[2]-bounds[0]; qh=bounds[3]-bounds[1]
    d=Drawing(side*mm,side*mm,transform=[side*mm/qw,0,0,side*mm/qh,0,0]); d.add(q)
    rect(x,y,side,side,WHITE); renderPDF.draw(d,c,x*mm,H-(y+side)*mm)
    c.linkURL('https://www.ochsushi.pl/',(x*mm,H-(y+side)*mm,(x+side)*mm,H-y*mm),relative=0)

def label(s,x,y,color=BURG):
    text(s,x,y,9,'Bold',color)

def brand(x,y,color=BURG,size=35):
    text('OCH! SUSHI',x,y,size,'DisplayBold',color)

def footer(x,w,num):
    line(x+10,278,x+w-10,278,ROSE,.45)
    text('OCH! SUSHI  /  MENU ZESTAWÓW',x+10,285,8,'Bold',MUTED)
    text(num,x+w-16,285,8,'Body',MUTED)

def marks(bleed,folds):
    if not bleed:return
    # Fold indicators only in the bleed, outside the finished leaflet.
    for x in folds:
        line(x,-2.5,x,-.6,INK,.35); line(x,297.6,x,299.5,INK,.35)

def exterior(bleed):
    rect(-bleed,-bleed,420+2*bleed,297+2*bleed,CREAM)
    # C-fold outside: tuck flap 138, back 141, front 141 mm.
    rect(-bleed,-bleed,138+bleed,297+2*bleed,PALE)
    label('POZNAJ NAS',12,19)
    text('Mały lokal.',12,39,28,'Display',BURG)
    text('Dużo smaku.',12,53,28,'Display',BURG)
    paragraph('Sushi i kuchnia japońska<br/>przy Częstochowskiej 1a w Warszawie.',12,64,111,12,18)
    line(12,89,124,89)
    paragraph('Wybierz swój zestaw i odkryj połączenia, na które masz dziś ochotę. Od warzywnych rolek po zestawy z rybami i owocami morza.',12,96,111,12,18)
    paragraph('Masz ulubione smaki?<br/><b>Porozmawiaj z nami przy zamówieniu.</b>',12,135,111,11,16)
    photo('801199451_1424497852875764_610524480166026377_n.jpg',12,166,114,100,.30)
    label('ZAPRASZAMY DO ŚRODKA',12,279)

    photo('802976373_2103886617186079_7467353935314648749_n.jpg',138,-bleed,141,84+bleed,.60)
    rect(149,65,91,12,CREAM)
    label('TWÓJ PRZYSTANEK NA SUSHI',153,73)
    label('ODWIEDŹ NAS',150,99)
    text('Częstochowska 1a',150,113,20,'DisplayBold',BURG)
    text('Warszawa',150,123,13)
    line(150,133,267,133)
    label('ZAMÓWIENIA TELEFONICZNE',150,145)
    text('453 338 734',150,161,28,'Bold',BURG)
    label('GODZINY PO OTWARCIU',150,179)
    text('Pon. - czw. i niedz.',150,190,11)
    text('12:00 - 21:00',235,190,11,'Bold')
    text('Piątek - sobota',150,199,11)
    text('12:00 - 22:00',235,199,11,'Bold')
    line(150,210,267,210)
    qr(150,220,34)
    label('MENU I ZAMÓWIENIA',190,230)
    paragraph('Zeskanuj kod<br/>i przejdź na naszą stronę.',190,235,75,10,15)
    text('www.ochsushi.pl',150,271,19,'Bold',BURG)
    text('Zamówienia online od uruchomienia lokalu.',150,281,8.5,'Body',MUTED)

    rect(279,-bleed,141+bleed,297+2*bleed,BURG)
    label('KUCHNIA JAPOŃSKA  /  WARSZAWA',291,19,CREAM)
    brand(290,42,CREAM,34)
    text('Twoja pora na sushi.',291,56,16,'Display',CREAM)
    photo('796568077_1398070595808545_6279008429769591184_n.jpg',289,68,121,145,.42)
    rect(289,201,89,12,CREAM)
    label('CZĘSTOCHOWSKA 1A',294,209)
    label('OTWARCIE',291,230,colors.HexColor('#E3BBC0'))
    text('Koniec września',291,245,25,'Display',CREAM)
    line(291,255,408,255,ROSE)
    text('Zajrzyj do menu',291,267,17,'Bold',CREAM)
    text('i wybierz swój zestaw.',291,278,12,'Body',CREAM)
    marks(bleed,[138,279])

def section(s,x,y,w):
    rect(x,y,w,10,BURG); text(s,x+3,y+6.8,11,'Bold',WHITE)
    return y+15

def menu_item(item,x,y,w,size=9.6):
    name=item['name'].replace('ZESTAW NR ','Zestaw ').replace('ZESTAW PROMO MAŁY','Promo mały').replace('ZESTAW PROMO','Promo')
    text(name,x,y+4.1,12,'Bold',BURG)
    count=f"{item['count']} szt."
    c.setFillColor(BURG); c.setFont('Bold',10)
    c.drawRightString((x+w)*mm,H-(y+4.1)*mm,count)
    desc=html.escape(item['description'])
    for word in ['FUTOMAKI','HOSOMAKI','CALIFORNIA','URAMAKI','TAMAGO MAKI','NIGIRI','TAMAGO']:
        desc=desc.replace(word,word.capitalize())
    ph=paragraph(desc,x,y+7,w,size,size*1.32)
    end=y+7+ph+3.8
    line(x,end,x+w,end,colors.HexColor('#DBC6C4'),.35)
    return end+4.4

def interior(bleed):
    rect(-bleed,-bleed,420+2*bleed,297+2*bleed,CREAM)
    rect(141,0,141,297,colors.HexColor('#F6EDE6'))
    panels=[(0,141,all_items[:7]),(141,141,all_items[7:12]),(282,138,all_items[12:])]
    for k,(x,w,items) in enumerate(panels):
        label('OCH! SUSHI  /  WYBIERZ SWÓJ ZESTAW',x+10,16)
        y=25; cw=w-20
        if k==0:
            y=section('ZESTAWY PROMOCYJNE',x+10,y,cw)
        elif k==1:
            y=section('ZESTAWY / NOWOŚCI',x+10,y,cw)
        else:
            y=section('ZESTAWY / NOWOŚCI',x+10,y,cw)
        for j,item in enumerate(items):
            if k==0 and j==2:y=section('ZESTAWY / NOWOŚCI',x+10,y+1,cw)
            if k==2 and j==1:y=section('ZESTAWY / STARA KARTA',x+10,y+1,cw)
            y=menu_item(item,x+10,y,cw,9.6)
        print('Panel',k+1,'menu bottom mm',round(y,1))
        assert y<269, (k,y)
        if y<250:
            label('PEŁNE MENU I CENY NA STRONIE',x+10,264)
            text('www.ochsushi.pl',x+10,272,11,'Bold',BURG)
        footer(x,w,str(k+1).zfill(2))
    marks(bleed,[141,282])

for filename,bleed in [('OCH-SUSHI-ulotka-projekt.pdf',0),('OCH-SUSHI-ulotka-spady-3mm.pdf',3)]:
    c=canvas.Canvas(str(OUT/filename),pagesize=(W+2*bleed*mm,H+2*bleed*mm),pageCompression=1)
    c.setTitle('OCH! SUSHI | Ulotka składana na trzy | Projekt otwarcia')
    c.setAuthor('Projekt dla OCH! SUSHI')
    for fun in [exterior,interior]:
        if bleed:
            c.setTrimBox((bleed*mm,bleed*mm,W+bleed*mm,H+bleed*mm))
            c.setBleedBox((0,0,W+2*bleed*mm,H+2*bleed*mm))
        c.saveState(); c.translate(bleed*mm,bleed*mm); fun(bleed); c.restoreState(); c.showPage()
    c.save()
    r=PdfReader(OUT/filename)
    assert len(r.pages)==2
    txt=' '.join(p.extract_text() for p in r.pages)
    assert '453 338 734' in txt and 'Częstochowska 1a' in txt
    assert txt.count('szt.')==18,txt.count('szt.')
    assert '\ufffd' not in txt
print('Created both PDFs; 18 menu entries verified.')

(OUT/'Uwagi-do-projektu.txt').write_text('''OCH! SUSHI - projekt ulotki, 10.09.2026

Format netto: A3 poziomo, 420 x 297 mm. Składanie w C.
Zewnętrzna strona (strona 1), od lewej: skrzydełko 138 mm / tył 141 mm / okładka 141 mm.
Wewnętrzna strona (strona 2), od lewej: 141 mm / 141 mm / 138 mm.
Wersja ze spadami: 426 x 303 mm, po 3 mm z każdej strony, ustawiony TrimBox.
Znaczniki zgięć występują tylko na spadzie. Schemat falcowania należy dopasować do szablonu wybranej drukarni.

To projekt do akceptacji. PDF zawiera fotografie RGB, nie jest certyfikowanym PDF/X. Profil barwny i wymagania produkcyjne należy ustalić z drukarnią.
Zachowano wszystkie 18 zestawów i ich składy z prototypu. Poprawiono podstawową interpunkcję i oczywiste literówki (awokado, mango, togarashi).
Cen nie dodano, ponieważ nie ma ich w prototypie. Godziny i dane kontaktowe pochodzą z prototypu.
Otwarcie: koniec września - zgodnie z informacją zamawiającego, bez daty dziennej.
QR: https://www.ochsushi.pl/ - zwykły link bez płatnego serwisu QR.
Użyte nowe zdjęcia: nr 14 na okładce, nr 4 na skrzydełku, nr 3 na tyle. Oryginały nie zostały zmienione, zastosowano kadrowanie w układzie strony.

Przed drukiem potwierdzić: menu i nazwy kategorii (w tym STARA KARTA), godziny, termin otwarcia oraz docelowy format i sposób składania.
''',encoding='utf-8')

from pathlib import Path
BASE=Path(__file__).with_name('build_leaflet.py')
exec(compile(BASE.read_text(encoding='utf-8').split('for filename,bleed in ')[0],str(BASE),'exec'))

for name,file in [('Body','Inter-400.ttf'),('Bold','Inter-700.ttf'),('Display','Outfit-600.ttf'),('DisplayBold','Outfit-800.ttf')]:
    pdfmetrics._fonts.pop(name,None)
    font=TTFont(name,str(TMP/'fonts'/file))
    font.face.name=font.face.name+b'-'+name.encode()
    pdfmetrics.registerFont(font)
INK=colors.HexColor('#333333'); BURG=colors.HexColor('#A05A64'); ROSE=colors.HexColor('#C4878E')
CREAM=colors.white; PALE=colors.HexColor('#F5E6E8'); MUTED=colors.HexColor('#6B6B6B')
DARK=colors.HexColor('#1A1A1A'); GREY=colors.HexColor('#F5F5F5'); LAVENDER=colors.HexColor('#8B7B9E')

def rounded(x,y,w,h,color,r=4):
    c.setFillColor(color); c.roundRect(x*mm,H-(y+h)*mm,w*mm,h*mm,r*mm,stroke=0,fill=1)

def pill(s,x,y,w,h=12,color=ROSE,txt=WHITE,size=11):
    rounded(x,y,w,h,color,h/2)
    c.setFillColor(txt); c.setFont('Display',size)
    c.drawCentredString((x+w/2)*mm,H-(y+h/2)*mm-size*.34,s)

def rounded_photo(name,x,y,w,h,r=5,anchor=.5):
    c.saveState(); p=c.beginPath(); p.roundRect(x*mm,H-(y+h)*mm,w*mm,h*mm,r*mm);c.clipPath(p,stroke=0)
    photo(name,x,y,w,h,anchor);c.restoreState()

def site_label(s,x,y,col=None):
    text(s,x,y,9,'Bold',col or BURG)

def location_map(x,y,w,h):
    import xml.etree.ElementTree as ET
    import math
    root=ET.parse(TMP/'assets/map.xml').getroot()
    nodes={n.attrib['id']:(float(n.attrib['lon']),float(n.attrib['lat'])) for n in root.findall('node')}
    lon,lat=20.9785486,52.2145593
    scale=w/410
    def xy(coord):
        return (x+w*.48+(coord[0]-lon)*111320*math.cos(math.radians(lat))*scale,
                y+h*.53-(coord[1]-lat)*111320*scale)
    rounded(x,y,w,h,colors.HexColor('#FAF8F5'),3)
    c.saveState();p=c.beginPath();p.roundRect(x*mm,H-(y+h)*mm,w*mm,h*mm,3*mm);c.clipPath(p,stroke=0)
    ways=[]
    for way in root.findall('way'):
        tags={t.attrib['k']:t.attrib['v'] for t in way.findall('tag')}
        coords=[xy(nodes[n.attrib['ref']]) for n in way.findall('nd') if n.attrib['ref'] in nodes]
        if len(coords)<2:continue
        path=c.beginPath();path.moveTo(coords[0][0]*mm,H-coords[0][1]*mm)
        for xx,yy in coords[1:]:path.lineTo(xx*mm,H-yy*mm)
        if 'building' in tags:
            c.setFillColor(colors.HexColor('#E8E2E1'));c.drawPath(path,fill=1,stroke=0)
        if tags.get('highway') in ['primary','secondary','tertiary','residential','living_street','service']:
            ways.append((tags,coords,path))
    for tags,coords,path in ways:
        c.setStrokeColor(colors.white);c.setLineWidth((2.4 if tags.get('name')=='Grójecka' else 1.7)*mm);c.drawPath(path,stroke=1)
    # Street labels placed along visible, source-backed geometry.
    for name in ['Częstochowska','Baśniowa']:
        segments=[]
        for tags,coords,path in ways:
            if tags.get('name')!=name:continue
            for a,b in zip(coords,coords[1:]):
                mx,my=(a[0]+b[0])/2,(a[1]+b[1])/2
                if x+13<mx<x+w-13 and y+6<my<y+h-6:
                    segments.append((math.dist(a,b),a,b))
        if segments:
            _,a,b=max(segments);mx,my=(a[0]+b[0])/2,(a[1]+b[1])/2
            angle=math.degrees(math.atan2(-(b[1]-a[1]),b[0]-a[0]))
            if angle>90:angle-=180
            if angle<-90:angle+=180
            c.saveState();c.translate(mx*mm,H-my*mm);c.rotate(angle);c.setFillColor(MUTED);c.setFont('Body',7);c.drawCentredString(0,2,name);c.restoreState()
    px,py=xy((lon,lat))
    c.setFillColor(BURG);c.circle(px*mm,H-py*mm,2.3*mm,stroke=0,fill=1)
    c.setFillColor(WHITE);c.circle(px*mm,H-py*mm,.8*mm,stroke=0,fill=1)
    rounded(px-15,py+4,39,12,WHITE,2)
    text('OCH! SUSHI',px-13,py+9,8,'DisplayBold',BURG)
    text('Częstochowska 1a',px-13,py+13,6.5,'Body',INK)
    c.saveState();c.translate((x+84)*mm,H-(y+23)*mm);c.rotate(62);c.setFillColor(MUTED);c.setFont('Body',7);c.drawCentredString(0,0,'Grójecka');c.restoreState()
    text('N ↑',x+w-10,y+7,7,'Bold',MUTED)
    c.restoreState()
    text('© OpenStreetMap contributors · openstreetmap.org/copyright',x,y+h+3.5,5.5,'Body',MUTED)
    c.linkURL('https://www.google.com/maps/search/?api=1&query=52.2145593,20.9785486',(x*mm,H-(y+h)*mm,(x+w)*mm,H-y*mm),relative=0)

def site_exterior(bleed):
    rect(-bleed,-bleed,420+2*bleed,297+2*bleed,WHITE)
    # About panel holds the sole venue photograph, without the floral inset.
    site_label('POZNAJ OCH! SUSHI',12,20)
    text('Mały lokal.',12,39,29,'DisplayBold',DARK)
    text('Dużo smaku.',12,53,29,'DisplayBold',DARK)
    rounded(12,61,19,1.5,ROSE,.75)
    paragraph('Sushi i kuchnia japońska przy<br/>Częstochowskiej 1a w Warszawie.',12,71,112,11.5,17,MUTED)
    paragraph('Wybierz swój zestaw i odkryj połączenia, na które masz dziś ochotę. Od warzywnych rolek po zestawy z rybami i owocami morza.',12,96,112,11.5,17,MUTED)
    rounded_photo(str(TMP/'assets/zestaw-sushi.png'),12,145,114,85.5,5,.5)
    paragraph('Masz ulubione smaki?<br/><b>Porozmawiaj z nami przy zamówieniu.</b>',12,265,114,10.5,15,MUTED)

    # Contact panel: pale backdrop and cards like the information section.
    rect(138,-bleed,141,297+2*bleed,GREY)
    site_label('JESTEŚMY BLISKO',150,20)
    text('Wpadnij po sushi.',150,38,26,'DisplayBold',DARK)
    rounded(150,49,117,43,WHITE)
    site_label('GDZIE JESTEŚMY',156,60)
    text('Częstochowska 1a',156,74,19,'DisplayBold',DARK)
    text('Warszawa',156,84,11,'Body',MUTED)
    rounded(150,98,117,37,WHITE)
    site_label('ZADZWOŃ DO NAS',156,109)
    text('453 338 734',156,126,28,'DisplayBold',BURG)
    rounded(150,141,117,49,WHITE)
    site_label('GODZINY OTWARCIA',156,152)
    text('Pon. - czw. i niedz.',156,165,10.5,'Body',MUTED)
    text('12:00 - 21:00',237,165,10.5,'Bold',DARK)
    text('Piątek - sobota',156,178,10.5,'Body',MUTED)
    text('12:00 - 22:00',237,178,10.5,'Bold',DARK)
    rounded(150,197,117,57,PALE)
    qr(155,207,35)
    site_label('MENU ONLINE',195,214)
    paragraph('Zeskanuj kod.<br/>Wybierz zestaw.<br/>Zamów na stronie.',195,220,64,10.5,16,INK)
    pill('www.ochsushi.pl',150,263,117,14,BURG,WHITE,17)

    # Cover: solid dark background, actual logo, Outfit heading and pink CTA.
    rect(279,-bleed,141+bleed,297+2*bleed,colors.HexColor('#EBCDD1'))
    c.drawImage(str(ROOT/'public/images/logo.png'),319*mm,H-70*mm,62*mm,62*mm,mask='auto')
    text('Niezapomniane',291,86,29,'DisplayBold',DARK)
    text('smaki w Twoim',291,100,29,'DisplayBold',DARK)
    text('mieście.',291,114,29,'DisplayBold',DARK)
    paragraph('Odkryj nasze zestawy sushi<br/>i znajdź swój ulubiony smak.',291,124,115,12,18,INK)
    pill('Zobacz menu w środku',291,149,101,15,BURG,WHITE,13)
    site_label('JAK DO NAS TRAFIĆ?',291,178)
    location_map(291,183,117,51)
    # Keep the supplied food photograph at a modest print size (400 x 300 px).
    site_label('ZAMÓW ONLINE',297,251,BURG)
    text('www.ochsushi.pl',297,269,25,'DisplayBold',DARK)
    text('Częstochowska 1a  /  Warszawa',291,287,10,'Body',INK)
    marks(bleed,[138,279])

def section(s,x,y,w):
    rounded(x,y,w,10,PALE,5)
    text(s,x+4,y+6.9,11,'DisplayBold',BURG)
    return y+15

def menu_item(item,x,y,w,size=9.2):
    name=item['name'].replace('ZESTAW NR ','Zestaw ').replace('ZESTAW PROMO MAŁY','Promo mały').replace('ZESTAW PROMO','Promo')
    desc=html.escape(item['description'])
    for word in ['FUTOMAKI','HOSOMAKI','CALIFORNIA','URAMAKI','TAMAGO MAKI','NIGIRI','TAMAGO']:
        desc=desc.replace(word,word.capitalize())
    st=ParagraphStyle('measure',fontName='Body',fontSize=size,leading=size*1.32)
    p=Paragraph(desc,st); _,ph=p.wrap((w-2)*mm,H)
    end=y+7+ph/mm+3.8
    rounded(x-2,y-1,w+4,end-y+1,WHITE,3)
    text(name,x+1,y+4.1,12,'DisplayBold',DARK)
    pill(f"{item['count']} szt.",x+w-20,y,20,6,PALE,BURG,9)
    paragraph(desc,x+1,y+7,w-2,size,size*1.32,MUTED)
    return end+4.4

def site_interior(bleed):
    rect(-bleed,-bleed,420+2*bleed,297+2*bleed,GREY)
    rect(141,0,141,297,colors.HexColor('#F5F0F7'))
    panels=[(0,141,all_items[:7]),(141,141,all_items[7:12]),(282,138,all_items[12:])]
    for k,(x,w,items) in enumerate(panels):
        site_label('OCH! SUSHI  /  WYBIERZ SWÓJ ZESTAW',x+10,16)
        y=section('ZESTAWY PROMOCYJNE' if k==0 else 'ZESTAWY / NOWOŚCI',x+10,25,w-20)
        for j,item in enumerate(items):
            if k==0 and j==2:y=section('ZESTAWY / NOWOŚCI',x+10,y+1,w-20)
            if k==2 and j==1:y=section('ZESTAWY / STARA KARTA',x+10,y+1,w-20)
            y=menu_item(item,x+10,y,w-20)
        print('V2 panel',k+1,'bottom',y)
        assert y<258,(k,y)
        pill('Pełne menu i ceny: ochsushi.pl',x+10,262,w-20,11,DARK,WHITE,10)
        line(x+10,279,x+w-10,279,colors.HexColor('#DEDEDE'))
        text('OCH! SUSHI  /  MENU ZESTAWÓW',x+10,286,8,'Bold',MUTED)
        text(str(k+1).zfill(2),x+w-16,286,8,'Body',MUTED)
    marks(bleed,[141,282])

for filename,bleed in [('OCH-SUSHI-ulotka-styl-strony.pdf',0),('OCH-SUSHI-ulotka-styl-strony-spady-3mm.pdf',3)]:
    c=canvas.Canvas(str(OUT/filename),pagesize=(W+2*bleed*mm,H+2*bleed*mm),pageCompression=1)
    c.setTitle('OCH! SUSHI | Ulotka w stylu strony | Outfit + Inter')
    c.setAuthor('Projekt dla OCH! SUSHI')
    for fun in [site_exterior,site_interior]:
        if bleed:
            c.setTrimBox((bleed*mm,bleed*mm,W+bleed*mm,H+bleed*mm));c.setBleedBox((0,0,W+2*bleed*mm,H+2*bleed*mm))
        c.saveState();c.translate(bleed*mm,bleed*mm);fun(bleed);c.restoreState();c.showPage()
    c.save()
    r=PdfReader(OUT/filename);txt=' '.join(p.extract_text() for p in r.pages)
    assert len(r.pages)==2 and txt.count('szt.')==18 and '\ufffd' not in txt
    print(filename,(OUT/filename).stat().st_size)

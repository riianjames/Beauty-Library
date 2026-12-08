from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path
import subprocess, random
out = Path(__file__).parent
for i, (bg, shade, metal) in enumerate([
    ((111,48,62),(155,21,55),(212,154,116)), ((166,107,78),(210,147,113),(230,188,149)),
    ((141,75,91),(207,84,119),(218,155,140)), ((100,117,86),(174,194,145),(226,217,173)),
    ((125,75,60),(216,142,82),(219,181,123)), ((106,82,124),(179,133,172),(225,191,216))],1):
    rng = random.Random(i)
    w,h = 720,405
    im=Image.new('RGB',(w,h))
    im.putdata([tuple(max(0,min(255,int(c + 46*(1-abs(x-480)/480-y/550)+rng.gauss(0,1.8)))) for c in bg)
                for y in range(h) for x in range(w)])
    layer=Image.new('RGBA',im.size)
    d=ImageDraw.Draw(layer)
    d.ellipse((30,282,686,402),fill=(31,13,19,105))
    d.ellipse((145,236,614,356),fill=(255,220,205,36))
    im=Image.alpha_composite(im.convert('RGBA'),layer.filter(ImageFilter.GaussianBlur(25)))
    obj=Image.new('RGBA',(250,350))
    d=ImageDraw.Draw(obj)
    if i in (1,3):
        d.polygon([(106,126),(109,65),(144,41),(149,124)],fill=shade)
        d.ellipse((108,40,148,64),fill=tuple(min(255,c+41) for c in shade))
        d.rounded_rectangle((96,112,158,248),9,fill=metal)
        d.rounded_rectangle((88,164,166,305),9,fill=(49,25,34),outline=metal,width=2)
        d.line((96,174,96,291),fill=(118,73,77),width=6)
    else:
        d.rounded_rectangle((70,109,181,303),22,fill=shade,outline=metal,width=4)
        d.rounded_rectangle((92,61,159,137),10,fill=metal)
        d.rounded_rectangle((80,132,100,281),8,fill=tuple(min(255,c+35) for c in shade))
        d.rectangle((104,185,168,227),fill=metal)
        d.line((112,201,159,201),fill=(72,48,46),width=2)
    obj=obj.rotate((-1)**i*(17+i*2),resample=Image.Resampling.BICUBIC)
    im.alpha_composite(obj,(245,32))
    still=out/f'{i}.jpg'
    im.convert('RGB').save(still,quality=87)
    subprocess.run(['ffmpeg','-v','error','-y','-i',str(still),'-vf',
                    "scale=1440:810,zoompan=z='1+0.06*(1-cos(on/160))':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=720:s=720x404:fps=24",
                    '-c:v','libx264','-threads','2','-preset','fast','-crf','23','-pix_fmt','yuv420p',
                    '-movflags','+faststart',str(out/f'{i}.mp4')],check=True)

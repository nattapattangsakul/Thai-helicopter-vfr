# Weather relay Worker (METAR / TAF ทางการจาก aviationweather.gov)

เบราว์เซอร์ดึง aviationweather.gov ตรง ๆ ไม่ได้ (ไม่มี CORS) Worker นี้ดึงให้ฝั่งเซิร์ฟเวอร์
แล้วส่งต่อให้แอพ พร้อม cache 2 นาที — รับเฉพาะ `/metar?ids=` และ `/taf?ids=` ด้วยรหัส ICAO
และตอบ CORS ให้เฉพาะเว็บแอพนี้ (`nattapattangsakul.github.io`, `localhost:8080`)

## ติดตั้งผ่านหน้าเว็บ Cloudflare (ไม่ต้องใช้ API token)
1. https://dash.cloudflare.com → **Workers & Pages** → **Create** → **Create Worker** (Start with Hello World)
2. ตั้งชื่อ `thv-wx` → **Deploy**
3. กด **Edit code** → ลบโค้ดเดิมทั้งหมด → วางเนื้อหาไฟล์ `worker.js` นี้ → **Deploy**
4. เปิด `https://thv-wx.<ชื่อบัญชี>.workers.dev/metar?ids=VTBD` ต้องเห็นบรรทัด `METAR VTBD ...`
5. ส่งลิงก์ `https://thv-wx.<ชื่อบัญชี>.workers.dev` ให้ Claude เพื่อเชื่อมเข้าแอพ

แพ็กเกจฟรีของ Workers รับได้ 100,000 request/วัน — เกินพอ

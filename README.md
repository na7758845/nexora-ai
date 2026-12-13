# NEXORA AI — Professional AI Chat Website

یہ ایک responsive full-stack AI chat website ہے — خوبصورت dark/light design، chat history،
streaming جواب (جواب لفظ بہ لفظ آتا ہے)، موبائل پر بھی مکمل چلتی ہے۔
کوئی package install کرنے کی ضرورت نہیں، صرف Node.js چاہیے۔

**Made by Muzammil Ahmed**

## Features
- Professional purple/blue design, dark + light theme
- Sidebar میں chat history (browser کے `localStorage` میں محفوظ), search, delete
- New Chat, Export chat (`.txt` download), Clear All
- Streaming AI جواب + Stop بٹن + Copy بٹن
- اردو، Roman Urdu اور English — جس زبان میں سوال، اسی میں جواب
- API key صرف server پر (`.env`)، browser میں کبھی نہیں جاتی
- API key نہ ہو تو **Demo Mode** میں website پھر بھی چلتی ہے
- Rate limit (30 requests فی منٹ فی IP) اور security headers

## ضروری چیزیں
- Node.js (18 یا اس سے نیا) — https://nodejs.org
- AI provider کی API key (Demo Mode کے لیے ضروری نہیں)
- انٹرنیٹ کنکشن

## کمپیوٹر پر چلانے کا طریقہ
1. ZIP فائل extract کریں۔
2. اس فولڈر میں Terminal / Command Prompt کھولیں۔
3. `.env.example` کی copy بنا کر اس کا نام `.env` رکھیں۔
4. `.env` میں اپنی API key درج کریں:
   ```
   OPENAI_API_KEY=apni-api-key-yahan
   OPENAI_MODEL=gpt-4o-mini
   ```
   `OPENAI_MODEL` میں اپنے اکاؤنٹ کے لیے دستیاب model کا نام رکھیں۔
5. ویب سائٹ چلائیں:
   ```bash
   npm start
   ```
6. Browser میں `http://localhost:3000` کھولیں۔

> `npm install` کی ضرورت نہیں — اس website میں کوئی external package استعمال نہیں ہوا۔

## فائلز
```
nexora-ai/
├── server.js              # Node.js server + AI chat API
├── package.json
├── .env.example           # settings کی مثال (copy کر کے .env بنائیں)
├── .gitignore             # .env کو GitHub پر جانے سے روکتا ہے
└── public/
    ├── index.html         # website کا page
    ├── styles.css         # design
    ├── app.js             # chat کا نظام
    ├── favicon.svg        # logo
    └── manifest.webmanifest
```

## آن لائن لگانا (Deploy)
کسی بھی Node.js hosting (مثلاً Render, Railway, VPS) پر یہی فولڈر upload کریں،
وہاں environment variables میں `OPENAI_API_KEY`, `OPENAI_MODEL` اور `PORT` set کریں،
اور start command `npm start` رکھیں۔

## اہم سیکیورٹی
- API key صرف `.env` میں رکھیں؛ اسے `public` فولڈر یا frontend JavaScript میں نہ لکھیں۔
- `.env` کسی کے ساتھ شیئر نہ کریں اور GitHub پر upload نہ کریں (`.gitignore` اسے روکتا ہے)۔
- Production پر لے جانے سے پہلے authentication، abuse protection، HTTPS، database،
  logging اور usage limits شامل کریں۔
- چیٹ ہسٹری فی الحال اسی browser کے `localStorage` میں محفوظ ہوتی ہے، اکاؤنٹ کے ساتھ sync نہیں ہوتی۔
- API استعمال کرنے پر provider کی قیمت کے مطابق خرچ ہو سکتا ہے۔ API key اور billing
  settings اپنے والدین/اکاؤنٹ کے مالک کی اجازت سے استعمال کریں۔

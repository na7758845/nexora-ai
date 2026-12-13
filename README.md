# NEXORA AI — Professional AI Chat Website

یہ ایک responsive full-stack AI chat website starter ہے۔

## ضروری چیزیں
- Node.js (18 یا اس سے نیا)
- AI provider کی API key
- انٹرنیٹ کنکشن

## کمپیوٹر پر چلانے کا طریقہ
1. ZIP فائل extract کریں۔
2. اس فولڈر میں Terminal / Command Prompt کھولیں۔
3. یہ کمانڈ چلائیں:

   ```bash
   npm install
   ```

4. `.env.example` کی copy بنا کر اس کا نام `.env` رکھیں۔
5. `.env` میں اپنی API key درج کریں۔ `OPENAI_MODEL` میں اپنے اکاؤنٹ کے لیے دستیاب model کا نام رکھیں۔
6. ویب سائٹ چلائیں:

   ```bash
   npm start
   ```

7. Browser میں `http://localhost:3000` کھولیں۔

## اہم سیکیورٹی
- API key صرف `.env` میں رکھیں؛ اسے `public` فولڈر یا frontend JavaScript میں نہ لکھیں۔
- `.env` کسی کے ساتھ شیئر نہ کریں اور GitHub پر upload نہ کریں۔
- یہ starter ہے، production پر لے جانے سے پہلے authentication، rate limiting، abuse protection، HTTPS، database، logging اور usage limits شامل کریں۔
- چیٹ ہسٹری فی الحال اسی browser کے `localStorage` میں محفوظ ہوتی ہے، اکاؤنٹ کے ساتھ sync نہیں ہوتی۔
- API استعمال کرنے پر provider کی قیمت کے مطابق خرچ ہو سکتا ہے۔ API key اور billing settings اپنے والدین/اکاؤنٹ کے مالک کی اجازت سے استعمال کریں۔

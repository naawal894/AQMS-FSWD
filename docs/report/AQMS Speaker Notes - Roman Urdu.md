# AQMS speaker notes — Roman Urdu

## Slide 1 — Air Quality Monitoring System

Assalam-o-alaikum. Aaj hum apna semester project AQMS present karenge. AQMS Pakistan ke shehron ki hawa ka haal dikhata hai, aglay ek ya do din ka andaaza deta hai, aur logon ko dhuen ki report karne ki sahulat deta hai.

## Slide 2 — Problem aur Objectives · Nawal

Sirf AQI ka number dekh kar pata nahi chalta ke reading kahan se aayi aur kitni purani hai. Alag sources ke numbers ki units bhi alag ho sakti hain. Is liye hum source aur time dikhate hain aur missing hours ko chart mein khali chhorte hain. Citizen dhuen ki report bhej kar uska status bhi dekh sakta hai.

## Slide 3 — Team ka Kaam · Nawal

Warda ne database ki bunyaad banayi, Ridge model tayyar kiya aur Lahore ke data par usay test kiya. Samra ne FastAPI ka pehla version banaya aur endpoints ki documentation likhi. Nawal ne React frontend banaya, backend ko shared database par laya, data providers connect kiye aur app Oracle Cloud par chalayi.

## Slide 4 — Data Sources aur Fallback · Warda

WAQI humein station ki reading deta hai. Hawanama shehar ki average reading deta hai, aur Open-Meteo CAMS hawa ki quality ka model estimate deta hai. Agar taaza reading na mile to hum CAMS estimate dikha sakte hain. Purani reading apne asal time ke saath dikhayi jati hai, aur jab koi reading ya estimate milay hi na to screen par unavailable likha aata hai.

## Slide 5 — Architecture aur Chaar Roles · Samra

User React ki screen dekhta hai. Nginx request FastAPI tak bhejta hai, aur FastAPI permissions check karke PostgreSQL se data leta hai. Background worker data collect karta hai, forecast banata hai aur alerts check karta hai. Citizen report karta hai, officer apne ilaqay mein investigation karta hai, Provincial Admin apne province ke cases aur requests dekhta hai, aur Super Admin poore system ko manage karta hai.

## Slide 6 — Database Design · Warda

PostgreSQL mein 16 tables hain. Province ke andar regions hain aur region ke andar cities hain. Har reading ek city ke saath save hoti hai, aur ek forecast run ke saath kai hourly predictions hoti hain. Alembic ki 13 migrations database ko step by step update karti hain.

## Slide 7 — Backend aur Worker · Samra

FastAPI mein login, monitoring, alerts aur staff workflows ke alag routers hain. Login par token milta hai, jis se backend user ko pehchanta hai aur uska access check karta hai. Worker pehle Hawanama, CAMS history, current CAMS aur WAQI ka data leta hai. Phir forecast update karta hai aur email alerts check karta hai. Agar ek provider fail ho jaye to baqi steps chal sakte hain.

## Slide 8 — Sign-In aur Citizen Monitor · Nawal

Left side par sign-in screen hai. Login ke baad user ko uske role ki screen milti hai, aur password bhool jaye to email code se reset kar sakta hai. Right side par Citizen Monitor hai. Yahan shehar select karke AQI, reading ka source aur uska time dekh sakte hain.

## Slide 9 — Map, City Details aur History · Nawal

Map par 102 verified shehar hain. Lahore ke marker par click karne se uski details khulti hain. History chart mein missing hours khali nazar aate hain. WAQI ke index scores aur Hawanama ki PM2.5 concentration alag series mein dikhayi jati hain, kyun ke unki units alag hain.

## Slide 10 — City Comparison aur Officer Inbox · Samra

Do shehron ko compare karte waqt app ek hi source ke woh ghantay leti hai jin mein dono shehron ka data ho. Doosri screen officer ka inbox hai. Citizen ki report pehle pending hoti hai. Officer investigation shuru karta hai aur kaam ho jaye to report resolved kar deta hai.

## Slide 11 — Ridge Model aur Lahore Results · Warda

Hum future AQI predict karte hain. Lahore ke puranay data par ek ghantay ki prediction test ki. Ridge ki average ghalti taqreeban 11.9 AQI points thi, jab ke aakhri reading ko repeat karne par ghalti 14.5 points thi. Yeh numbers Lahore ke ek ghantay wale test ke hain, is liye live 24 aur 48 ghantay ki performance us run ke apne scores se dekhi jati hai.

## Slide 12 — Forecast Kaise Banta Hai · Warda

Worker pehle WAQI, phir Hawanama aur phir CAMS check karta hai. Ek forecast ke liye ek source ke 240 lagataar ghantay chahiye, aur aakhri reading teen ghantay se zyada purani nahi honi chahiye. Ridge pichlay 1, 2, 3, 6 aur 24 ghantay ki AQI aur din ka waqt use karta hai. Pehle aglay ghantay ka andaaza lagata hai, phir us andaazay ko use karke us se aglay ghantay ka andaaza lagata hai.

## Slide 13 — Redis aur Operations Dashboard · Nawal

Redis recent history ka response kuch der ke liye yaad rakhta hai, taake dobara wohi request jaldi chale. Agar Redis available na ho to app PostgreSQL se history le sakti hai. Super Admin dashboard mein dekh sakta hai ke worker chal raha hai, data kitna taaza hai aur requests kitni der le rahi hain.

## Slide 14 — Docker, Nginx aur Scaling · Nawal

Docker Compose web, API, worker, database aur cache ko alag services mein chalata hai. Ek migration service startup par database tayyar karti hai. Nginx web requests handle karta hai aur bohat zyada requests ko limit karta hai. Zyada load ke liye doosri API copy chal sakti hai, aur humne backup ko alag database mein restore karke bhi check kiya.

## Slide 15 — Frontend Testing · Nawal

Humne desktop aur mobile par screens check ki. City search, favorites, maps, charts aur password recovery bhi test ki. Humne yeh bhi check kiya ke Citizen admin page na khol sakay aur map tiles fail hon to boundaries phir bhi nazar aayen. Slide par diye gaye test results report ke waqt ke hain.

## Slide 16 — Backend aur Infrastructure Testing · Warda

Backend par humne check kiya ke login ke baghair protected data na mile aur officer doosray ilaqay ka record na khol sakay. Ek hi verification code ko ek saath bheja to sirf ek request kamyab hui. Humne duplicate alerts, Redis band honay par database fallback aur backup restore bhi test kiya. Load test mein 1,200 ki 1,200 read requests kamyab rahin.

## Slide 17 — Oracle Cloud Deployment · Nawal

Humne app Oracle Cloud ki VM par chalayi. GitHub Actions tests chalata hai aur usi commit ki Docker images banata hai. VM par database migrations aur zaroori seed data ke baad services start hoti hain. Aakhir mein hum check karte hain ke public HTTPS page khul raha hai aur protected API login ke baghair access nahi deti.

## Slide 18 — Conclusion aur Future Work · Tamam Members

AQMS mein user hawa ka haal, forecast aur incident report ka status ek jagah dekh sakta hai. Humne seekha ke reading ka source aur time saaf dikhana, aur permissions backend par check karna zaroori hai. Agay hum 24 aur 48 ghantay ke forecasts ko aur test karna chahte hain, pending localities verify karna chahte hain aur asli users ke saath mobile usability check karna chahte hain. Shukriya. Agar aap ke sawalat hain to hum jawab denge.

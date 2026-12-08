// =======================================================
// THE BOULEVARD PLATFORM - CORE ENGINE & API
// Master Controller for Memberships, Vouchers & Staff Hub
// =======================================================

require('dotenv').config();
const express = require('express');
const { GoogleGenAI } = require('@google/genai');
const path = require('path');
const { google } = require('googleapis');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 3000;

// Enable JSON parsing for incoming payloads
app.use(express.json({ limit: '6mb' }));
app.use((req, res, next) => {
    console.log('📡 [' + new Date().toLocaleTimeString('en-GB') + '] ' + req.method + ' ' + req.url);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    next();
});

// Safely serve only public assets (images, styles) without exposing sensitive root files
app.use(express.static(path.join(__dirname, 'public')));

// =======================================================
// 1. MASTER ENGINE CONFIGURATION
// =======================================================
const CONFIG = {
    SPREADSHEET_ID: process.env.SPREADSHEET_ID || '1aHkKaqQbgAhv0wpZEOeZ4o_uZXnrlBRa2PpEyMOvx6Y',
    
    // Core Tab Names
    MEMBERS_SHEET: 'Members',
    VOUCHERS_SHEET: 'Vouchers',
    STAFF_SHEET: 'Staff',
    AUDIT_SHEET: 'Audit Log',
    WIFI_SHEET: 'Wi-Fi Sessions',
    WIFI_LEADS_SHEET: 'WiFi_Leads',
    VENUE_API_KEY: process.env.VENUE_API_KEY || 'blvd_wifi_secure_lead_token_2026',
    PROMO_SHEET: 'Promos & Draws',
    
    // Email Dispatcher Settings
    EMAIL_SENDER_NAME: process.env.EMAIL_SENDER_NAME || 'The Boulevard Restaurant',
    EMAIL_USER: process.env.EMAIL_USER || '', 
    EMAIL_PASS: process.env.EMAIL_PASS || '', 
    
    DAYS_BEFORE_BIRTHDAY: 7,
    BDAY_VALIDITY_DAYS: 30,
    MEMBERSHIP_PREFIX: 'BLVD-',
    LOGO_URL: 'https://images.squarespace-cdn.com/content/v1/669e65e9577f4441eb75298e/d107dcab-66d1-4b91-9017-3fda8135a61e/Boulevard-Logo-HEADER.png',

    // Dynamic Brand Theming
    BRAND_PRIMARY: process.env.BRAND_PRIMARY || '#757468',
    BRAND_ACCENT: process.env.BRAND_ACCENT || '#718281',
    BRAND_BG: process.env.BRAND_BG || '#F9F9F6',
    BRAND_TEXT: process.env.BRAND_TEXT || '#2C2C2A'
};

// Column Mappings: Members Tab (A to N)
const MEMBER_COL = {
    memberId: 1, firstName: 2, lastName: 3, email: 4, phone: 5, dob: 6, homeVenue: 7, 
    dateJoined: 8, status: 9, wifiVisits: 10, lastVisitDate: 11, lastVisitVenue: 12, consent: 13, notes: 14, eveningPass: 15, source: 16, reviewSent: 17
};

// Column Mappings: Vouchers Tab (A to N)
const VOUCHER_COL = {
    dateCreated: 1, code: 2, category: 3, value: 4, recipientName: 5, recipientEmail: 6, 
    expiryDate: 7, status: 8, redeemedDate: 9, redeemedVenue: 10, redeemedBy: 11, tableRef: 12, createdBy: 13, notes: 14
};

// Column Mappings: Staff Tab (A to F)
const STAFF_COL = {
    username: 1, pin: 2, displayName: 3, role: 4, assignedVenue: 5, status: 6
};

// Helper: Authenticated Google Sheets instance
function getSheetsClient() {
    const auth = new google.auth.GoogleAuth({
        keyFile: 'credentials.json',
        scopes: ['https://www.googleapis.com/auth/spreadsheets']
    });
    return google.sheets({ version: 'v4', auth });
}

// Helper: Normalise OCR lookalike characters so handwritten codes (e.g. YW6127 vs YWILT) still match
function normalizeOcrSkeleton(str) {
    return String(str || '')
        .toUpperCase()
        .replace(/^BLVD(CH|B|C)?-/, '')
        .replace(/[OQ]/g, '0')
        .replace(/[IL1]/g, '1')
        .replace(/[Z2]/g, '2')
        .replace(/[S5]/g, '5')
        .replace(/[G6]/g, '6')
        .replace(/[B8]/g, '8');
}

// Helper: Secure unique code generator
function generateSecureCode(prefix, length = 6) {
    const cleanChars = 'ACDEFHJKLMNPRTVWXY3479';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += cleanChars.charAt(Math.floor(Math.random() * cleanChars.length));
    }
    return `${prefix}${result}`;
}

// Helper: Write structured action log to Audit Log tab
async function writeAuditLog(req, user, recipient, actionText) {
    try {
        const sheets = getSheetsClient();
        const timestamp = new Date().toLocaleString('en-GB');
        const ipAddress = req.ip || req.headers['x-forwarded-for'] || 'Localhost';
        
        await sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: `${CONFIG.AUDIT_SHEET}!A:F`,
            valueInputOption: 'USER_ENTERED',
            requestBody: {
                values: [[timestamp, actionText, user || 'SYSTEM', recipient || 'N/A', '', ipAddress]]
            }
        });
    } catch (err) {
        console.error("Audit log write failed:", err.message);
    }
}

// =======================================================
// 2. CUSTOMER SIGNUP INTERFACE (CONVERSATIONAL PWA)
// URL: http://localhost:3000/join
// =======================================================
app.get('/join', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <script>
                window.onerror = function(msg, url, line, col, err) {
                    fetch('/api/debug-log', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ msg: String(msg), line: line, col: col, stack: err ? String(err.stack) : '' })
                    }).catch(() => {});
                };
            </script>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
            <title>Join The Boulevard Family</title>
            <script src="https://cdn.tailwindcss.com"></script>
            <style>
            
                @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400;1,500;1,600;1,700&display=swap');
                :root {
                    --brand-primary: ${CONFIG.BRAND_PRIMARY};
                    --brand-accent: ${CONFIG.BRAND_ACCENT};
                    --brand-bg: ${CONFIG.BRAND_BG};
                    --brand-text: ${CONFIG.BRAND_TEXT};
                }
                body {
                    font-family: 'Plus Jakarta Sans', sans-serif;
                    background-color: var(--brand-bg);
                    color: var(--brand-text);
                    -webkit-font-smoothing: antialiased;
                }
                .brand-card {
                    background: #FFFFFF;
                    border: 1px solid #E5E5E0;
                    box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.08);
                }
                .bg-taupe { background-color: var(--brand-primary); }
                .hover-bg-taupe:hover { filter: brightness(0.9); }
                .text-taupe { color: var(--brand-primary); }
                .border-taupe { border-color: var(--brand-primary); }
                
                .bg-slate-teal { background-color: var(--brand-accent); }
                .text-slate-teal { color: var(--brand-accent); }
            </style>
        </head>
        <body class="min-h-screen flex items-center justify-center p-4 selection:bg-[#718281] selection:text-white">

            <!-- Loading Spinner Overlay -->
            <div id="loadingOverlay" class="fixed inset-0 bg-white/80 backdrop-blur-md z-50 flex items-center justify-center hidden">
                <div class="flex flex-col items-center">
                    <div class="animate-spin rounded-full h-10 w-10 border-2 border-[#757468] border-b-transparent"></div>
                    <p class="text-xs font-semibold uppercase tracking-widest text-[#757468] mt-4">Connecting to The Boulevard...</p>
                </div>
            </div>

            <div class="w-full max-w-md mx-auto relative">
                
                <!-- Progress Bar -->
                <div id="progressContainer" class="w-full bg-[#E5E5E0] h-1.5 rounded-full mb-6 overflow-hidden hidden">
                    <div id="progressBar" class="bg-slate-teal h-full transition-all duration-300" style="width: 16%;"></div>
                </div>

                <!-- SCREEN 1: WELCOME & HERO IMAGE -->
                <div id="screen1" class="brand-card p-8 rounded-3xl text-center">
                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-16 mx-auto mb-6 object-contain">
                    <span class="inline-block text-[11px] font-extrabold tracking-widest text-slate-teal uppercase bg-[#718281]/10 px-3 py-1.5 rounded-full mb-3">The Inner Circle</span>
                    <h1 class="text-2xl font-extrabold tracking-tight text-[#2C2C2A] mb-2">Join the Boulevard family</h1>
                    <p class="text-[#6B6B6B] text-sm leading-relaxed mb-6">Become a member today. Exclusive treats and special perks await those who join us across East Wittering and Selsey.</p>
                    
                    <div class="mb-8 overflow-hidden rounded-2xl border border-[#E5E5E0] shadow-sm bg-[#F9F9F6]">
                        <img src="/window-sign.webp" alt="The Boulevard Window Signage" class="w-full h-48 object-cover">
                    </div>

                    <button onclick="goToScreen(2)" class="w-full bg-taupe hover-bg-taupe text-white font-bold py-4 rounded-2xl text-sm transition-all shadow-md active:scale-[0.99]">
                        Let's Get You Signed Up
                    </button>
                </div>

                <!-- SCREEN 2: NAME -->
                <div id="screen2" class="brand-card p-8 rounded-3xl text-left hidden">
                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-8 mx-auto mb-6 object-contain opacity-80">
                    <p class="text-[10px] font-bold uppercase tracking-widest text-slate-teal mb-1">Step 1 of 5</p>
                    <h2 class="text-2xl font-extrabold text-[#2C2C2A] mb-2">What's your name?</h2>
                    <p class="text-[#6B6B6B] text-xs mb-6">So the team know who to say hello to when you visit.</p>
                    
                    <div class="space-y-4 mb-8">
                        <div>
                            <label class="block text-[11px] font-bold text-taupe uppercase tracking-wider mb-2">First Name</label>
                            <input type="text" id="custFirstName" placeholder="e.g. Sarah" class="w-full px-4 py-3.5 bg-[#F9F9F6] border border-[#D1D1C7] rounded-2xl focus:border-taupe text-[#2C2C2A] outline-none font-medium text-sm">
                        </div>
                        <div>
                            <label class="block text-[11px] font-bold text-taupe uppercase tracking-wider mb-2">Last Name</label>
                            <input type="text" id="custLastName" placeholder="e.g. Jenkins" class="w-full px-4 py-3.5 bg-[#F9F9F6] border border-[#D1D1C7] rounded-2xl focus:border-taupe text-[#2C2C2A] outline-none font-medium text-sm">
                        </div>
                    </div>

                    <button onclick="validateStep2()" class="w-full bg-taupe hover-bg-taupe text-white font-bold py-4 rounded-2xl text-sm transition-all shadow-md">
                        Continue
                    </button>
                </div>

                <!-- SCREEN 3: EMAIL -->
                <div id="screen3" class="brand-card p-8 rounded-3xl text-left hidden">
                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-8 mx-auto mb-6 object-contain opacity-80">
                    <p class="text-[10px] font-bold uppercase tracking-widest text-slate-teal mb-1">Step 2 of 5</p>
                    <h2 class="text-2xl font-extrabold text-[#2C2C2A] mb-2">Where shall we send your treats?</h2>
                    <p class="text-[#6B6B6B] text-xs mb-6">We will email your digital membership pass here.</p>
                
                    <div class="mb-8">
                        <label class="block text-[11px] font-bold text-taupe uppercase tracking-wider mb-2">Email Address</label>
                        <input type="email" id="custEmail" placeholder="sarah@example.com" class="w-full px-4 py-3.5 bg-[#F9F9F6] border border-[#D1D1C7] rounded-2xl focus:border-taupe text-[#2C2C2A] outline-none font-medium text-sm">
                        <p id="emailValidationMsg" class="text-red-500 text-xs mt-2 hidden"></p>
                    </div>

                    <button onclick="validateStep3()" class="w-full bg-taupe hover-bg-taupe text-white font-bold py-4 rounded-2xl text-sm transition-all shadow-md">
                        Continue
                    </button>
                </div>

                <!-- SCREEN 4: PHONE NUMBER -->
                <div id="screen4" class="brand-card p-8 rounded-3xl text-left hidden">
                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-8 mx-auto mb-6 object-contain opacity-80">
                    <p class="text-[10px] font-bold uppercase tracking-widest text-slate-teal mb-1">Step 3 of 5</p>
                    <h2 class="text-2xl font-extrabold text-[#2C2C2A] mb-6">Phone Number</h2>
                    
                    <div class="mb-8">
                        <input type="tel" id="custPhone" placeholder="07123 456789" class="w-full px-4 py-3.5 bg-[#F9F9F6] border border-[#D1D1C7] rounded-2xl focus:border-taupe text-[#2C2C2A] outline-none font-medium text-sm">
                    </div>

                    <button onclick="goToScreen(5)" class="w-full bg-taupe hover-bg-taupe text-white font-bold py-4 rounded-2xl text-sm transition-all shadow-md">
                        Continue
                    </button>
                    <button onclick="goToScreen(5)" class="w-full text-center text-xs font-semibold text-[#888888] mt-4 hover:text-[#2C2C2A] transition">
                        Skip for now
                    </button>
                </div>

                <!-- SCREEN 5: BIRTHDAY -->
                <div id="screen5" class="brand-card p-8 rounded-3xl text-left hidden">
                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-8 mx-auto mb-6 object-contain opacity-80">
                    <p class="text-[10px] font-bold uppercase tracking-widest text-slate-teal mb-1">Step 4 of 5</p>
                    <h2 class="text-2xl font-extrabold text-[#2C2C2A] mb-2">When is your birthday?</h2>
                    <p class="text-[#6B6B6B] text-xs mb-6">We drop a surprise treat straight to your inbox every year.</p>
                    
                    <div class="mb-8">
                        <label class="block text-[11px] font-bold text-taupe uppercase tracking-wider mb-2">Date of Birth</label>
                        <div class="grid grid-cols-3 gap-2">
                            <div>
                                <label class="block text-[10px] font-bold text-[#888888] uppercase mb-1">Day</label>
                                <select id="dobDay" class="w-full px-3 py-3.5 bg-[#F9F9F6] border border-[#D1D1C7] rounded-2xl focus:border-taupe text-[#2C2C2A] outline-none font-semibold text-sm">
                                    <option value="" disabled selected>DD</option>
                                </select>
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold text-[#888888] uppercase mb-1">Month</label>
                                <select id="dobMonth" class="w-full px-3 py-3.5 bg-[#F9F9F6] border border-[#D1D1C7] rounded-2xl focus:border-taupe text-[#2C2C2A] outline-none font-semibold text-sm">
                                    <option value="" disabled selected>MM</option>
                                    <option value="01">Jan</option>
                                    <option value="02">Feb</option>
                                    <option value="03">Mar</option>
                                    <option value="04">Apr</option>
                                    <option value="05">May</option>
                                    <option value="06">Jun</option>
                                    <option value="07">Jul</option>
                                    <option value="08">Aug</option>
                                    <option value="09">Sep</option>
                                    <option value="10">Oct</option>
                                    <option value="11">Nov</option>
                                    <option value="12">Dec</option>
                                </select>
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold text-[#888888] uppercase mb-1">Year</label>
                                <select id="dobYear" class="w-full px-3 py-3.5 bg-[#F9F9F6] border border-[#D1D1C7] rounded-2xl focus:border-taupe text-[#2C2C2A] outline-none font-semibold text-sm">
                                    <option value="" disabled selected>YYYY</option>
                                </select>
                            </div>
                        </div>
                    </div>

                    <button onclick="validateStep5()" class="w-full bg-taupe hover-bg-taupe text-white font-bold py-4 rounded-2xl text-sm transition-all shadow-md">
                        Continue
                    </button>
                </div>

                <!-- SCREEN 6: HOME RESTAURANT -->
                <div id="screen6" class="brand-card p-8 rounded-3xl text-left hidden">
                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-8 mx-auto mb-6 object-contain opacity-80">
                    <p class="text-[10px] font-bold uppercase tracking-widest text-slate-teal mb-1">Step 5 of 5</p>
                    <h2 class="text-2xl font-extrabold text-[#2C2C2A] mb-2">Which Boulevard is your usual?</h2>
                    <p class="text-[#6B6B6B] text-xs mb-6">We will tailor updates to your favourite coastal spot.</p>
                    
                    <div class="space-y-3 mb-8">
                        <label class="flex items-center p-4 bg-[#F9F9F6] rounded-2xl border border-[#D1D1C7] cursor-pointer hover:border-taupe transition">
                            <input type="radio" name="venueChoice" value="East Wittering" class="accent-[#757468] w-4 h-4" checked>
                            <span class="ml-3 font-semibold text-sm text-[#2C2C2A]">East Wittering</span>
                        </label>
                        <label class="flex items-center p-4 bg-[#F9F9F6] rounded-2xl border border-[#D1D1C7] cursor-pointer hover:border-taupe transition">
                            <input type="radio" name="venueChoice" value="Selsey" class="accent-[#757468] w-4 h-4">
                            <span class="ml-3 font-semibold text-sm text-[#2C2C2A]">Selsey</span>
                        </label>
                        <label class="flex items-center p-4 bg-[#F9F9F6] rounded-2xl border border-[#D1D1C7] cursor-pointer hover:border-taupe transition">
                            <input type="radio" name="venueChoice" value="Both" class="accent-[#757468] w-4 h-4">
                            <span class="ml-3 font-semibold text-sm text-[#2C2C2A]">I visit both</span>
                        </label>
                    </div>

                    <!-- MARKETING CONSENT TICK BOX -->
                    <label class="flex items-start p-4 mb-6 bg-[#F9F9F6] rounded-2xl border border-[#D1D1C7] cursor-pointer hover:border-taupe transition text-left">
                        <input type="checkbox" id="custMarketingConsent" class="accent-[#757468] w-5 h-5 mt-0.5 rounded cursor-pointer">
                        <span class="ml-3 text-xs leading-relaxed text-[#5F656F] font-medium">
                            I consent to receive exclusive treats, birthday gifts, and special promotions from the Boulevard family.
                        </span>
                    </label>

                    <button onclick="submitRegistration()" class="w-full bg-taupe hover-bg-taupe text-white font-bold py-4 rounded-2xl text-sm transition-all shadow-md">
                        Complete Membership
                    </button>
                </div>

                <!-- SCREEN 7: OUR STORY & WELCOME (HERITAGE STORYBOOK) -->
                <div id="screen7" class="p-8 rounded-3xl text-left hidden border border-[#E5E5E0] shadow-sm" style="background-color: #F9F9F6;">
                    <span id="cardHolderName" class="hidden"></span>
                    <span id="cardMemberId" class="hidden"></span>
                    <span id="cardVenueDisplay" class="hidden"></span>

                    <!-- PROMINENT PERSONALISED WELCOME -->
                    <div class="text-center pt-2 pb-10 border-b border-[#E5E5E0]">
                        <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-16 mx-auto mb-5 object-contain">
                        <h2 class="text-3xl font-black text-[#2C2C2A] tracking-tight leading-tight">
                            Welcome to our family, <span id="welcomeFirstName" class="capitalize">Sarah</span>
                        </h2>
                        <p class="text-sm font-medium text-[#757468] mt-3 italic leading-relaxed max-w-xs mx-auto">
                            Your official member pass is being prepared and will arrive in your email soon.
                        </p>
                    </div>

                    <!-- STORYBOOK SECTION -->
                    <div class="pt-10">

                        <!-- TOP IMAGE: RAW EAST WITTERING HERITAGE -->
                        <div class="flex justify-center my-6">
                            <img src="/Witold.png" onerror="this.onerror=null; this.src='/Witold.jpg'; if(!this.src) this.src='/Witold.webp';" alt="East Wittering Boulevard 1981" class="w-48 max-w-[210px] h-auto object-contain block mx-auto" style="transform: rotate(-3.5deg); filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.12));">
                        </div>

                        <!-- THE STORY: UNBOXED PURE NARRATIVE -->
                        <div class="my-10">
                            <h3 class="text-base font-black tracking-widest uppercase mb-4 text-[#2C2C2A]">OUR STORY</h3>
                            <div class="space-y-4 text-sm leading-relaxed italic text-[#2C2C2A]">
                                <p>The Boulevard began in the 1980s with a passion for great food and community. Founded by husband and wife duo Paul and Celia, our story is one of dedication to serving fresh, wholesome meals to the growing Wittering community and its seasonal visitors.</p>
                                <p>Starting with a simple menu of pies and battered fish down Shore Road, Paul and Celia quickly realised the need to diversify. They introduced a style of &quot;quick casual&quot; dining that prioritised high quality food, warm hospitality, and efficient service, ensuring no customer had to wait longer than necessary.</p>
                                <p>In 2008, we expanded to Selsey, taking over the beloved Riviera restaurant. We gave it new life as our sister site, introducing a traditional carvery alongside our signature dishes. Today, both locations continue to offer delicious, honest food in a welcoming atmosphere.</p>
                            </div>
                        </div>

                        <!-- BOTTOM IMAGE: RAW SELSEY RIVIERA HERITAGE -->
                        <div class="flex justify-center my-6">
                            <img src="/Selseyold.png" onerror="this.onerror=null; this.src='/Selseyold.jpg'; if(!this.src) this.src='/Selseyold.png.webp';" alt="Selsey Riviera 2008" class="w-48 max-w-[210px] h-auto object-contain block mx-auto" style="transform: rotate(3deg); filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.12));">
                        </div>

                    </div>
                </div>

                <!-- SCREEN 8: RETURNING MEMBER SOFT-LANDING -->
                <div id="screenExisting" class="brand-card p-8 rounded-3xl text-center hidden">
                    <h2 class="text-2xl font-extrabold text-[#2C2C2A] mb-1">Welcome Back</h2>
                    <p id="existingWelcomeText" class="text-[#6B6B6B] text-xs mb-6">You are already an active member of The Boulevard family.</p>

                    <div class="bg-white p-6 rounded-3xl border-2 border-taupe shadow-xl mb-6 text-center relative overflow-hidden">
                        <img src="${CONFIG.LOGO_URL}" alt="Boulevard" class="h-10 mx-auto mb-4 object-contain">
                        <span class="text-[9px] uppercase tracking-widest text-slate-teal font-extrabold block mb-1">Boulevard Member Pass</span>
                        <h3 id="existingName" class="text-xl font-extrabold text-[#2C2C2A] mb-4">Member</h3>
                        
                        <div class="bg-[#F9F9F6] rounded-2xl p-4 border border-[#E5E5E0] mb-3">
                            <span class="text-[9px] uppercase tracking-widest text-[#888888] block mb-1">Your Member ID</span>
                            <div id="existingMemberId" class="font-mono font-black text-2xl tracking-widest text-taupe">BLVD-1001</div>
                        </div>

                        <div class="flex justify-between items-center text-[10px] text-[#888888] px-2">
                            <span>Status: <strong class="text-emerald-600">ACTIVE</strong></span>
                            <span id="existingVenue">The Boulevard</span>
                        </div>
                    </div>

                    <p class="text-xs text-[#6B6B6B] mb-6">
                        No need to register again. Your membership and birthday treats are fully up to date.
                    </p>

                    <button onclick="window.location.href='/join'" class="w-full bg-taupe hover-bg-taupe text-white font-bold py-4 rounded-2xl text-sm transition-all shadow-md">
                        Return to Home
                    </button>
                </div>

            </div>

            <script>
                let registrationData = {
                    firstName: '', lastName: '', email: '', phone: '', dob: '', homeVenue: 'East Wittering', source: 'Direct / Website'
                };

                function handleWifiRedirect() {
                    const params = new URLSearchParams(window.location.search);
                    const emailParam = params.get('email');
                    const firstParam = params.get('first') || params.get('firstName');
                    const lastParam = params.get('last') || params.get('lastName');
                    const venueParam = params.get('venue');
                    const sourceParam = params.get('source');

                    if (sourceParam) {
                        registrationData.source = sourceParam === 'wifi' ? (venueParam ? 'Wi-Fi - ' + venueParam : 'Wi-Fi - Selsey') : sourceParam;
                    } else if (venueParam && venueParam.toLowerCase().includes('wifi')) {
                        registrationData.source = venueParam;
                    }

                    if (firstParam) {
                        const el = document.getElementById('custFirstName');
                        if (el) el.value = firstParam.trim();
                        registrationData.firstName = firstParam.trim();
                    }
                    if (lastParam) {
                        const el = document.getElementById('custLastName');
                        if (el) el.value = lastParam.trim();
                        registrationData.lastName = lastParam.trim();
                    }
                    if (venueParam) {
                        const venueNormalized = venueParam.toLowerCase().includes('selsey') ? 'Selsey' : (venueParam.toLowerCase().includes('wittering') ? 'East Wittering' : venueParam);
                        registrationData.homeVenue = venueNormalized;
                        const venueRadio = document.querySelector('input[name="venueChoice"][value="' + venueNormalized + '"]');
                        if (venueRadio) venueRadio.checked = true;
                    }
                    if (emailParam) {
                        const cleanEmail = emailParam.trim().toLowerCase();
                        const el = document.getElementById('custEmail');
                        if (el) el.value = cleanEmail;
                        registrationData.email = cleanEmail;
                    }
                }
                document.addEventListener('DOMContentLoaded', handleWifiRedirect);
                handleWifiRedirect();

                const screens = ['screen1', 'screen2', 'screen3', 'screen4', 'screen5', 'screen6', 'screen7', 'screenExisting'];

                function toggleSpinner(show) {
                    document.getElementById('loadingOverlay').classList.toggle('hidden', !show);
                }

                function goToScreen(stepNumber) {
                    screens.forEach(s => document.getElementById(s).classList.add('hidden'));
                    document.getElementById('progressContainer').classList.remove('hidden');
                    
                    const target = document.getElementById('screen' + stepNumber);
                    if (target) target.classList.remove('hidden');

                    const percentage = Math.round((stepNumber / 6) * 100);
                    document.getElementById('progressBar').style.width = percentage + '%';
                }

                function goToExistingCheck() {
                    const email = prompt("Enter your email address to look up your card:");
                    if (email) checkExistingEmail(email);
                }

                function validateStep2() {
                    const first = document.getElementById('custFirstName').value.trim();
                    const last = document.getElementById('custLastName').value.trim();
                    if (!first) { alert("Please enter your first name."); return; }
                    registrationData.firstName = first;
                    registrationData.lastName = last;
                    goToScreen(3);
                }

                async function validateStep3() {
                    const email = document.getElementById('custEmail').value.trim().toLowerCase();
                    const msg = document.getElementById('emailValidationMsg');
                    msg.classList.add('hidden');

                    if (!email || !email.includes('@') || !email.includes('.')) {
                        msg.textContent = "Please enter a valid email address.";
                        msg.classList.remove('hidden');
                        return;
                    }

                    toggleSpinner(true);
                    const check = await fetch('/api/member/check', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: email })
                    }).then(r => r.json());
                    toggleSpinner(false);

                    if (check.exists) {
                        displayExistingCard(check.firstName, check.memberId, check.venue);
                        return;
                    }

                    registrationData.email = email;
                    goToScreen(4);
                }

                function initDobSelectors() {
                    const daySelect = document.getElementById('dobDay');
                    const yearSelect = document.getElementById('dobYear');
                    if (!daySelect || !yearSelect || daySelect.options.length > 1) return;
                    for (let d = 1; d <= 31; d++) {
                        const val = d < 10 ? '0' + d : '' + d;
                        daySelect.add(new Option(val, val));
                    }
                    const currentYr = new Date().getFullYear();
                    for (let y = currentYr - 10; y >= 1920; y--) {
                        yearSelect.add(new Option(String(y), String(y)));
                    }
                }
                document.addEventListener('DOMContentLoaded', initDobSelectors);
                initDobSelectors();

                function validateStep5() {
                    const day = document.getElementById('dobDay').value;
                    const month = document.getElementById('dobMonth').value;
                    const year = document.getElementById('dobYear').value;
                    if (!day || !month || !year) { alert("Please select your date of birth so we can send your birthday voucher."); return; }
                    registrationData.dob = year + '-' + month + '-' + day;
                    goToScreen(6);
                }

                function displayExistingCard(name, memberId, venue) {
                    screens.forEach(s => document.getElementById(s).classList.add('hidden'));
                    document.getElementById('progressContainer').classList.add('hidden');
                    
                    document.getElementById('existingName').textContent = name;
                    document.getElementById('existingMemberId').textContent = memberId;
                    document.getElementById('existingVenue').textContent = venue || 'The Boulevard';
                    document.getElementById('existingWelcomeText').textContent = \`Great to see you again, \${name}. You are already signed up.\`;
                    
                    document.getElementById('screenExisting').classList.remove('hidden');
                }

                async function checkExistingEmail(email) {
                    toggleSpinner(true);
                    const res = await fetch('/api/member/check', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: email })
                    }).then(r => r.json());
                    toggleSpinner(false);

                    if (res.exists) {
                        displayExistingCard(res.firstName, res.memberId, res.venue);
                    } else {
                        alert("We could not find a membership registered under that email. Let's get you signed up.");
                        document.getElementById('custEmail').value = email;
                        goToScreen(2);
                    }
                }

                async function submitRegistration() {
                    const venue = document.querySelector('input[name="venueChoice"]:checked').value;
                    const isConsented = document.getElementById('custMarketingConsent').checked;
                    if (!isConsented) {
                        alert("Please tick the consent box to receive your membership treats and birthday rewards.");
                        return;
                    }
                    
                    registrationData.homeVenue = venue;
                    registrationData.phone = document.getElementById('custPhone').value.trim();

                    toggleSpinner(true);
                    const res = await fetch('/api/member/signup', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            firstName: registrationData.firstName,
                            lastName: registrationData.lastName,
                            email: registrationData.email,
                            phone: registrationData.phone,
                            dob: registrationData.dob,
                            homeVenue: registrationData.homeVenue,
                            marketingConsent: isConsented,
                            source: registrationData.source || 'Direct / Website'
                        })
                    }).then(r => r.json());
                    toggleSpinner(false);

                    if (res.success) {
                        screens.forEach(s => document.getElementById(s).classList.add('hidden'));
                        document.getElementById('progressContainer').classList.add('hidden');
                        
                        const welcomeNameEl = document.getElementById('welcomeFirstName');
                        if (welcomeNameEl) welcomeNameEl.textContent = registrationData.firstName || 'Friend';
                        
                        document.getElementById('screen7').classList.remove('hidden');
                    } else if (res.isDuplicate) {
                        displayExistingCard(registrationData.firstName, res.memberId, registrationData.homeVenue);
                    } else {
                        alert("Registration error: " + res.message);
                    }
                }

                // Developer preview shortcut: Jump straight to Screen 7
                if (window.location.search.includes('step=7')) {
                    screens.forEach(s => document.getElementById(s).classList.add('hidden'));
                    document.getElementById('progressContainer').classList.add('hidden');
                    const welcomeNameEl = document.getElementById('welcomeFirstName');
                    if (welcomeNameEl && !registrationData.firstName) welcomeNameEl.textContent = 'Sarah';
                    document.getElementById('screen7').classList.remove('hidden');
                }
            </script>
        </body>
        </html>
    `);
});

// =======================================================
// 3. STAFF HUB TERMINAL INTERFACE (HTML/CSS/JS)
// URL: http://localhost:3000/
// =======================================================
app.get('/', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Boulevard Staff Hub</title>
            <script src="https://cdn.tailwindcss.com"></script>
            <style>
                @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400;1,500;1,600;1,700&display=swap');
                :root {
                    --brand-primary: ${CONFIG.BRAND_PRIMARY};
                    --brand-accent: ${CONFIG.BRAND_ACCENT};
                    --brand-bg: ${CONFIG.BRAND_BG};
                    --brand-text: ${CONFIG.BRAND_TEXT};
                }
                body {
                    font-family: 'Plus Jakarta Sans', sans-serif;
                    background-color: var(--brand-bg);
                    color: var(--brand-text);
                    -webkit-font-smoothing: antialiased;
                }
                .premium-card {
                    background: #ffffff;
                    border: 1px solid #E5E5E0;
                    border-radius: 16px;
                    box-shadow: 0 4px 25px -4px rgba(0, 0, 0, 0.05);
                }
                .tab-btn {
                    color: #718281;
                    font-weight: 700;
                    transition: all 0.2s ease;
                }
                .tab-btn.active {
                    background-color: var(--brand-primary);
                    color: #ffffff;
                    font-weight: 700;
                    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
                }
                .brand-btn-primary {
                    background-color: var(--brand-primary);
                    color: #ffffff;
                    transition: filter 0.15s ease-out;
                }
                .brand-btn-primary:hover {
                    filter: brightness(0.9);
                }
                input::-webkit-outer-spin-button, input::-webkit-inner-spin-button {
                    -webkit-appearance: none;
                    margin: 0;
                }
                .option-btn { transition: all 0.15s ease-out; }
                .option-btn:active:not(:disabled) { transform: scale(0.98); }
                .locked-active {
                    background-color: #ecfdf5 !important;
                    border-color: #10b981 !important;
                    color: #065f46 !important;
                }
                .blurred-future {
                    filter: blur(4.5px);
                    opacity: 0.32;
                    pointer-events: none;
                    user-select: none;
                    transform: scale(0.99);
                    transition: all 0.3s ease-out;
                }
                .active-question {
                    filter: none !important;
                    opacity: 1 !important;
                    pointer-events: auto !important;
                    user-select: auto !important;
                    transform: scale(1) !important;
                }
            </style>
        </head>
        <body class="min-h-screen flex items-center justify-center p-6">

            <div id="loadingOverlay" class="fixed inset-0 bg-stone-900/20 backdrop-blur-sm z-50 flex items-center justify-center hidden">
                <div class="bg-white p-6 rounded-2xl shadow-xl border border-stone-200 flex flex-col items-center">
                    <div class="animate-spin rounded-full h-8 w-8 border-2 border-stone-800 border-b-transparent"></div>
                    <p class="text-xs font-semibold uppercase tracking-wider text-stone-500 mt-3">Communicating with Database...</p>
                </div>
            </div>

            <div id="app" class="w-full max-w-4xl my-auto">
                
                <!-- LOGIN VIEW -->
                <div id="loginView" class="premium-card max-w-md mx-auto p-10">
                    <div class="text-center mb-8">
                        <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-16 mx-auto mb-4 object-contain">
                        <h1 class="text-2xl font-bold tracking-tight text-stone-900">Boulevard Staff Terminal</h1>
                        <p class="text-xs text-stone-400 font-medium uppercase tracking-widest mt-1">Terminal Sign In Required</p>
                    </div>
                    <!-- Handle submit immediately so tapping Sign In never reloads the page blank -->
                    <form id="loginForm" onsubmit="executeLogin(event)" class="space-y-4">
                        <div>
                            <label class="block text-xs font-bold text-stone-500 uppercase tracking-wider mb-2">Staff Username</label>
                            <input type="text" id="username" required class="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl focus:border-stone-800 focus:bg-white outline-none font-medium text-sm">
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-stone-500 uppercase tracking-wider mb-2">Password / PIN</label>
                            <input type="password" id="password" required class="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl focus:border-stone-800 focus:bg-white outline-none font-medium text-sm tracking-widest">
                        </div>
                        <button type="submit" class="w-full brand-btn-primary py-3.5 rounded-xl font-semibold text-sm transition shadow-sm mt-2">
                            Sign In to Terminal
                        </button>
                        <div id="loginError" class="text-red-600 text-xs font-medium text-center bg-red-50 p-3 rounded-xl border border-red-100 hidden"></div>
                    </form>
                </div>

                <!-- MAIN INTERFACE VIEW -->
                <div id="mainApp" class="premium-card p-10 hidden">
                    <div class="flex flex-wrap justify-between items-end border-b border-slate-100 pb-6 mb-6 gap-4">
                        <div class="flex items-center space-x-4">
                            <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" class="h-12 object-contain">
                            <div>
                                <h1 class="text-2xl font-bold tracking-tight text-slate-900">Boulevard Tools</h1>
                                <p id="venueIndicator" class="text-xs text-slate-400 font-semibold uppercase tracking-wider mt-0.5">Terminal Active</p>
                            </div>
                        </div>
                        <div class="flex items-center space-x-3 text-sm">
                            <a href="/join" target="_blank" class="text-xs font-bold text-amber-600 bg-amber-50 px-3 py-2 rounded-lg hover:bg-amber-100 transition">Open Customer Portal ↗</a>
                            <div id="adminControls" class="hidden flex items-center space-x-2">
                                <button id="testBdayBtn" type="button" class="text-xs font-bold text-blue-600 bg-blue-50 px-3 py-2 rounded-lg hover:bg-blue-100 transition">Run Birthday Scan</button>
                                <button id="runEveningBatchBtn" type="button" class="text-xs font-bold text-emerald-700 bg-emerald-50 px-3 py-2 rounded-lg hover:bg-emerald-100 transition">Run 7PM Batch Now</button>
                            </div>
                            <span id="userDisplay" class="font-semibold text-slate-700 bg-slate-100 px-3 py-2 rounded-lg text-xs"></span>
                            <button id="logoutBtn" class="text-xs font-bold text-red-600 bg-red-50 px-3 py-2 rounded-lg hover:bg-red-100 transition">Logout</button>
                        </div>
                    </div>

                    <div class="flex p-1.5 bg-slate-100 rounded-2xl mb-8 max-w-lg border border-slate-200">
                        <button id="tabFinder" data-tab="finder" class="tab-btn active flex-1 py-3 px-4 rounded-xl text-xs md:text-sm text-center">Voucher Finder & Redemptions</button>
                        <button id="tabGenerator" data-tab="generator" class="tab-btn flex-1 py-3 px-4 rounded-xl text-xs md:text-sm text-center">Issue New Vouchers</button>
                    </div>

                    <!-- TAB 1: FINDER & REDEMPTION -->
                    <div id="finderContent" class="tab-panel">
                        <h2 class="text-lg font-bold text-slate-900 mb-1">Verify or Redeem Codes</h2>
                        <p class="text-xs text-slate-400 mb-6 font-medium">Verify cash cards, charity certificates, birthday treats, or Boulevard member IDs.</p>
                        
                        <div class="space-y-6">
                            <div>
                                <div class="flex items-center justify-between mb-2">
                                    <label class="block text-xs font-bold text-slate-400 uppercase tracking-wider">Enter Code</label>
                                    <button type="button" onclick="openCodeScanner()" class="inline-flex items-center space-x-1.5 text-xs font-bold text-white bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg shadow-sm transition active:scale-95">
                                        <span>📷 Scan Code with Camera</span>
                                    </button>
                                </div>
                                <div class="flex flex-col sm:flex-row shadow-sm rounded-xl overflow-hidden border border-slate-200">
                                    <select id="finderPrefix" class="w-full sm:w-auto px-4 py-3.5 bg-slate-50 border-b sm:border-b-0 sm:border-r border-slate-200 text-slate-900 font-bold font-mono text-sm outline-none cursor-pointer">
                                        <option value="BLVDB-" selected>BLVDB- (Birthday Treat)</option>
                                        <option value="BLVDC-">BLVDC- (Cash Gift)</option>
                                        <option value="BLVD-">BLVD- (Member ID)</option>
                                        <option value="BLVDCH-">BLVDCH- (Charity Donation)</option>
                                    </select>
                                    <input type="text" id="finderCode" class="w-full px-4 py-3.5 bg-white uppercase font-mono tracking-widest text-base font-bold outline-none" placeholder="e.g. 9K2L4X">
                                </div>
                            </div>

                            <div class="flex space-x-4">
                                <button id="checkBtn" class="w-1/2 bg-slate-900 text-white py-3.5 rounded-xl font-semibold text-sm hover:bg-slate-800 transition">
                                    Verify Code
                                </button>
                                <button id="useBtn" class="w-1/2 bg-red-600 text-white py-3.5 rounded-xl font-semibold text-sm hover:bg-red-700 transition disabled:opacity-20" disabled>
                                    Mark as REDEEMED
                                </button>
                            </div>
                        </div>

                        <div id="finderStatus" class="mt-6 p-4 rounded-xl font-bold text-center text-xs hidden"></div>
                        
                        <div id="finderResultDetails" class="mt-6 bg-slate-50 border border-slate-200 rounded-xl p-6 hidden text-center">
                            <h3 class="text-xs font-bold text-slate-400 uppercase tracking-widest border-b border-slate-200 pb-3 mb-6 text-left">Code Verification Dossier</h3>
                            <div class="space-y-6">
                                <div>
                                    <span class="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Customer / Recipient</span>
                                    <div id="detailName" class="text-3xl font-black text-slate-900"></div>
                                </div>
                                
                                <div class="bg-white rounded-xl p-4 border border-slate-200 max-w-sm mx-auto shadow-sm">
                                    <span class="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Scanned Voucher Code</span>
                                    <div id="detailCode" class="font-mono font-black text-2xl tracking-[0.2em] text-slate-900"></div>
                                </div>

                                <div class="grid grid-cols-2 gap-4 max-w-md mx-auto">
                                    <div class="bg-white p-3 rounded-xl border border-slate-200">
                                        <span class="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Type & Value</span>
                                        <div id="detailType" class="text-lg font-bold text-emerald-700"></div>
                                    </div>
                                    <div class="bg-white p-3 rounded-xl border border-slate-200">
                                        <span class="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Expiry Date</span>
                                        <div id="detailValue" class="text-lg font-bold text-slate-700"></div>
                                    </div>
                                </div>

                                <div class="pt-2 border-t border-slate-200">
                                    <span class="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-3">Redemption Status</span>
                                    <div id="detailStatus" class="inline-block px-6 py-2.5 rounded-xl text-lg font-black tracking-wide border"></div>
                                    <div id="usedAuditCard" class="mt-4 p-4 rounded-xl bg-red-50 border border-red-200 text-left hidden max-w-sm mx-auto">
                                        <span class="block text-[10px] font-bold text-red-800 uppercase tracking-wider mb-2">Previous Redemption Record</span>
                                        <div class="text-xs text-red-700 space-y-1">
                                            <div><span class="font-bold">When:</span> <span id="auditWhen"></span></div>
                                            <div><span class="font-bold">Where:</span> <span id="auditWhere"></span></div>
                                            <div><span class="font-bold">Who:</span> <span id="auditWho"></span></div>
                                        </div>
                                    </div>
                                    <div id="dossierActionBox" class="mt-6 pt-4 border-t border-slate-200 hidden">
                                        <button id="dossierUseBtn" type="button" class="w-full bg-red-600 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-red-700 transition shadow-sm">
                                            Mark as REDEEMED
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- TAB 2: VOUCHER GENERATOR -->
                    <div id="generatorContent" class="tab-panel hidden">
                        <div class="flex items-center justify-between mb-4">
                            <div>
                                <h2 class="text-lg font-bold text-slate-900 mb-1">Create Customer Gift Vouchers</h2>
                                <p class="text-xs text-slate-400 font-medium">Issue digital codes or log charity donations directly to the master ledger.</p>
                            </div>
                            <span id="charityApprovedBadge" class="hidden text-xs font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300 px-3 py-1.5 rounded-xl">
                                ✓ Charity Authorised
                            </span>
                        </div>
                        
                        <form id="generatorForm" class="grid grid-cols-1 md:grid-cols-2 gap-8">
                            <div class="space-y-4">
                                <div class="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl flex items-center justify-between">
                                    <div class="flex items-center">
                                        <input type="checkbox" id="genCharity" onchange="toggleCharityVetting(this.checked)" class="w-4 h-4 text-slate-900 border-slate-300 rounded focus:ring-slate-900 accent-slate-900 cursor-pointer">
                                        <label for="genCharity" class="ml-2.5 block text-xs font-bold text-slate-800 cursor-pointer">Charity / Community Request (90 Day Expiry)</label>
                                    </div>
                                    <button type="button" id="reAssessBtn" onclick="openCharityModal()" class="text-[11px] font-bold text-amber-800 underline hidden">Re-evaluate</button>
                                </div>
                                <div>
                                    <label class="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Recipient Full Name</label>
                                    <input type="text" id="genName" required class="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:border-slate-900 focus:bg-white outline-none text-sm font-medium" placeholder="e.g. David Henderson">
                                </div>
                                <div>
                                    <label class="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Recipient Email Address <span class="text-slate-400 font-normal">(Optional)</span></label>
                                    <input type="email" id="genEmail" class="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:border-slate-900 focus:bg-white outline-none text-sm font-medium" placeholder="Leave blank to write on physical cards">
                                </div>
                                <div>
                                    <label class="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Total Amount (£)</label>
                                    <input type="number" id="genAmount" step="5" min="5" required class="w-full px-4 py-3 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-slate-900 outline-none font-bold text-lg" placeholder="e.g. 50">
                                    <p id="amountLockNotice" class="text-[11px] text-emerald-700 font-bold mt-1.5 hidden">🔒 Locked to Charity Allocation Tier</p>
                                </div>
                            </div>

                            <div class="flex flex-col">
                                <div id="breakdownContainer" class="p-5 bg-slate-50 border border-dashed border-slate-300 rounded-xl hidden text-center flex-grow mb-5">
                                    <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-3">Denomination Breakdown</p>
                                    <div id="breakdownList" class="space-y-2 text-left"></div>
                                    <p class="text-[10px] text-slate-400 mt-3 italic text-center">* Quantities can be adjusted manually.</p>
                                </div>
                                <button type="submit" class="w-full bg-slate-900 text-white py-4 rounded-xl font-bold text-sm hover:bg-slate-800 transition mt-auto shadow-sm">
                                    Generate & Log Vouchers
                                </button>
                            </div>
                        </form>
                        <div id="generatorStatus" class="mt-6"></div>
                    </div>

                </div>
            </div>

            <!-- CHARITY VETTING MODAL (THE CHARITY WALL) -->
            <!-- CAMERA CODE SCANNER MODAL (HANDS-FREE VIEWFINDER) -->
            <div id="scannerModal" class="fixed inset-0 bg-slate-950/90 backdrop-blur-sm z-50 flex items-center justify-center p-3 hidden">
                <div class="bg-white rounded-3xl max-w-lg w-full p-4 shadow-2xl border border-slate-200">
                    <div class="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
                        <div>
                            <h3 class="text-sm font-black text-slate-900">Instant Code Scanner</h3>
                            <p class="text-[11px] text-slate-500">Works with or without BLVD prefix — just point camera</p>
                        </div>
                        <button type="button" onclick="closeCodeScanner()" class="text-slate-400 hover:text-slate-700 font-bold text-xl px-2">✕</button>
                    </div>

                    <div class="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] mb-3 border-2 border-slate-800">
                        <video id="scannerVideo" autoplay playsinline muted class="w-full h-full object-cover"></video>
                        <div class="absolute inset-0 flex items-center justify-center pointer-events-none">
                            <!-- Tall, wide target box so handwritten codes fit easily -->
                            <div class="w-[92%] h-28 border-2 border-emerald-400 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] flex flex-col justify-between p-2">
                                <span class="self-center text-[10px] font-bold uppercase tracking-widest text-emerald-300 bg-black/65 px-2.5 py-0.5 rounded-full">Point Anywhere Over Code</span>
                                <span id="liveOcrPreview" class="self-center text-[11px] font-mono text-white/80 bg-black/60 px-2 py-0.5 rounded empty:hidden"></span>
                            </div>
                        </div>
                    </div>

                    <div id="scannerStatusText" class="text-center text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 py-2.5 px-3 rounded-xl">
                        Starting camera...
                    </div>
                    <button type="button" id="snapScanBtn" onclick="captureAndReadFrame()" class="mt-3 w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-black text-sm rounded-2xl shadow-lg flex items-center justify-center gap-2 transition">
                        <span>📸</span>
                        <span>Snap &amp; Read Code</span>
                    </button>
                </div>
            </div>

            <div id="charityModal" style="display:none!important" class="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-50 flex items-center justify-center p-3 md:p-6 hidden" style="display:none!important;">
                <div class="bg-white rounded-3xl max-w-lg w-full p-6 md:p-7 shadow-2xl border border-slate-200 relative max-h-[92vh] flex flex-col justify-between overflow-y-auto">
                    
                    <!-- MODAL HEADER -->
                    <div class="border-b border-slate-100 pb-3 mb-3">
                        <div class="flex items-center justify-between">
                            <span class="text-[9px] font-black uppercase tracking-widest text-[#718281] bg-slate-100 px-2.5 py-0.5 rounded-full">Community Vetting</span>
                            <div class="flex items-center space-x-2">
                                <span id="modalRoleBadge" class="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">SERVER</span>
                                <button onclick="closeCharityModal(false)" class="text-slate-400 hover:text-slate-600 font-bold text-sm p-1">✕</button>
                            </div>
                        </div>
                        <div class="flex items-center justify-between mt-2">
                            <h2 class="text-base font-black text-slate-900">Charity Allocation Vetting</h2>
                            <button id="modalAdminQuickOverride" onclick="openAdminOverrideDialog('Direct header bypass')" class="hidden bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-xl shadow-sm transition active:scale-95">
                                ⚡ Admin Override
                            </button>
                        </div>
                    </div>

                    <!-- COLLAPSED ANSWER BADGES (LIFTS ANSWERS UP) -->
                    <div id="modalCollapsedSummary" class="space-y-1.5 mb-3 empty:hidden"></div>

                    <!-- STAGE 1: DEALBREAKERS -->
                    <div id="modalStageDealbreakers" class="space-y-3">
                        <div class="bg-amber-50 border border-amber-200 px-3.5 py-2.5 rounded-2xl flex items-center justify-between">
                            <span class="text-[10px] font-black uppercase tracking-wider text-amber-900">Pre-Check</span>
                            <span class="text-[10px] font-bold text-amber-700">2 Sanity Questions</span>
                        </div>

                        <div class="space-y-2.5">
                            <div class="bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                                <p class="text-xs font-bold text-slate-800 mb-2.5">1. Have we supported this exact organisation in the last 6 months?</p>
                                <div class="grid grid-cols-2 gap-2.5" id="group-m-db1">
                                    <button type="button" onclick="lockModalDealbreaker('db1', 'NO', 'group-m-db1', this)" class="option-btn py-3.5 px-3 bg-white border-2 border-slate-200 rounded-xl font-bold text-xs text-slate-800">No</button>
                                    <button type="button" onclick="lockModalDealbreaker('db1', 'YES', 'group-m-db1', this)" class="option-btn py-3.5 px-3 bg-white border-2 border-slate-200 rounded-xl font-bold text-xs text-red-600">Yes</button>
                                </div>
                            </div>

                            <div class="bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                                <p class="text-xs font-bold text-slate-800 mb-2.5">2. Is the event happening in less than 48 hours?</p>
                                <div class="grid grid-cols-2 gap-2.5" id="group-m-db2">
                                    <button type="button" onclick="lockModalDealbreaker('db2', 'NO', 'group-m-db2', this)" class="option-btn py-3.5 px-3 bg-white border-2 border-slate-200 rounded-xl font-bold text-xs text-slate-800">No</button>
                                    <button type="button" onclick="lockModalDealbreaker('db2', 'YES', 'group-m-db2', this)" class="option-btn py-3.5 px-3 bg-white border-2 border-slate-200 rounded-xl font-bold text-xs text-red-600">Yes</button>
                                </div>
                            </div>
                        </div>

                        <button id="modalBtnProceed" onclick="evaluateModalDealbreakers()" class="w-full py-3.5 bg-slate-900 text-white rounded-xl font-black text-xs uppercase tracking-wider shadow-sm mt-2 hidden active:scale-95 transition">
                            Proceed to Scoring Questions
                        </button>
                    </div>

                    <!-- STAGE 2: SCORING (LIFTED & BLURRED UPCOMING) -->
                    <div id="modalStageQuestions" class="space-y-4 hidden">
                        <!-- Q1: LOCATION -->
                        <div id="mq-card-1" class="active-question space-y-2">
                            <span class="text-[10px] font-black uppercase tracking-widest text-[#718281]">Question 1 of 6</span>
                            <h3 class="text-sm font-black text-slate-900">Where is the event or organisation based?</h3>
                            <div class="space-y-2 pt-1" id="mq-group-1">
                                <button type="button" onclick="commitModalAnswer('mq-card-1', 'mq-card-2', 'Location', 'Selsey or Witterings', 4, this, 'mq-group-1')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Selsey or The Witterings</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-1', 'mq-card-2', 'Location', 'Manhood Peninsula', 2, this, 'mq-group-1')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Manhood Peninsula (Birdham, Sidlesham)</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-1', 'mq-card-2', 'Location', 'Chichester', 1, this, 'mq-group-1')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Chichester & Immediate Surrounds</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-1', 'mq-card-2', 'Location', 'Outside Area', 0, this, 'mq-group-1')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Outside Area / Non-Local</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                            </div>
                        </div>

                        <!-- Q2: ATTENDANCE -->
                        <div id="mq-card-2" class="blurred-future space-y-2">
                            <span class="text-[10px] font-black uppercase tracking-widest text-[#718281]">Question 2 of 6</span>
                            <h3 class="text-sm font-black text-slate-900">Expected Crowd Size</h3>
                            <div class="space-y-2 pt-1" id="mq-group-2">
                                <button type="button" onclick="commitModalAnswer('mq-card-2', 'mq-card-3', 'Crowd', 'Over 200 people', 3, this, 'mq-group-2')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Over 200 people</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-2', 'mq-card-3', 'Crowd', '51 to 200 people', 2, this, 'mq-group-2')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>51 to 200 people</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-2', 'mq-card-3', 'Crowd', '1 to 50 people', 1, this, 'mq-group-2')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>1 to 50 people</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                            </div>
                        </div>

                        <!-- Q3: VOUCHER USE -->
                        <div id="mq-card-3" class="blurred-future space-y-2 hidden">
                            <span class="text-[10px] font-black uppercase tracking-widest text-[#718281]">Question 3 of 6</span>
                            <h3 class="text-sm font-black text-slate-900">How will the voucher be presented?</h3>
                            <div class="space-y-2 pt-1" id="mq-group-3">
                                <button type="button" onclick="commitModalAnswer('mq-card-3', 'mq-card-4', 'Format', 'Live Stage Auction', 3, this, 'mq-group-3')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Live Stage Auction (Announced on stage)</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-3', 'mq-card-4', 'Format', 'Raffle or Draw', 2, this, 'mq-group-3')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Raffle or Main Prize Draw</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-3', 'mq-card-4', 'Format', 'Other (0 pts)', 0, this, 'mq-group-3')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Other (Tombola, table quiz, etc.)</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                            </div>
                        </div>

                        <!-- Q4: CAUSE -->
                        <div id="mq-card-4" class="blurred-future space-y-2 hidden">
                            <span class="text-[10px] font-black uppercase tracking-widest text-[#718281]">Question 4 of 6</span>
                            <h3 class="text-sm font-black text-slate-900">What is the primary cause or beneficiary?</h3>
                            <div class="space-y-2 pt-1" id="mq-group-4">
                                <button type="button" onclick="commitModalAnswer('mq-card-4', 'mq-card-5', 'Cause', 'Children or Food', 3, this, 'mq-group-4')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Children, Youth or Food Poverty</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-4', 'mq-card-5', 'Cause', 'Health or Education', 2, this, 'mq-group-4')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Health, Hospice or Education</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-4', 'mq-card-5', 'Cause', 'General Community', 1, this, 'mq-group-4')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>General Community / Local Sports</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-4', 'mq-card-5', 'Cause', 'Other', 0, this, 'mq-group-4')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>None of the above / Other</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                            </div>
                        </div>

                        <!-- Q5: PREVIOUS SUPPORT -->
                        <div id="mq-card-5" class="blurred-future space-y-2 hidden">
                            <span class="text-[10px] font-black uppercase tracking-widest text-[#718281]">Question 5 of 6</span>
                            <h3 class="text-sm font-black text-slate-900">When did The Boulevard last support them?</h3>
                            <div class="space-y-2 pt-1" id="mq-group-5">
                                <button type="button" onclick="commitModalAnswer('mq-card-5', 'mq-card-6', 'History', 'Never supported', 2, this, 'mq-group-5')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Never supported before</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-5', 'mq-card-6', 'History', 'Supported > 12m ago', 1, this, 'mq-group-5')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Supported over 12 months ago</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalAnswer('mq-card-5', 'mq-card-6', 'History', 'Supported 6-12m ago', 0, this, 'mq-group-5')" class="option-btn w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-left flex items-center justify-between">
                                    <span>Supported between 6 to 12 months ago</span>
                                    <span class="icon text-xs font-black"></span>
                                </button>
                            </div>
                        </div>

                        <!-- Q6: PROMOTIONAL RECIPROCITY -->
                        <div id="mq-card-6" class="blurred-future space-y-2 hidden">
                            <span class="text-[10px] font-black uppercase tracking-widest text-[#718281]">Question 6 of 6</span>
                            <h3 class="text-sm font-black text-slate-900">Guaranteed Promotional Coverage?</h3>
                            <p class="text-xs text-slate-500 mb-2">Social media tag or logo printed in event programme.</p>
                            <div class="grid grid-cols-2 gap-2.5 pt-1" id="mq-group-6">
                                <button type="button" onclick="commitModalFinalAnswer('Yes (Guaranteed)', 2, this, 'mq-group-6')" class="option-btn py-3.5 px-3 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-slate-800 flex items-center justify-center">
                                    <span>Yes (Guaranteed)</span>
                                    <span class="icon ml-1.5 text-xs font-black"></span>
                                </button>
                                <button type="button" onclick="commitModalFinalAnswer('No / Unsure', 0, this, 'mq-group-6')" class="option-btn py-3.5 px-3 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-xs text-slate-500 flex items-center justify-center">
                                    <span>No / Unsure</span>
                                    <span class="icon ml-1.5 text-xs font-black"></span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- STAGE 3: RESULT -->
                    <div id="modalStageResults" class="text-center py-4 hidden">
                        <div id="modalResultIcon" class="text-5xl mb-2"></div>
                        <h3 id="modalResultTitle" class="text-xl font-black mb-1"></h3>
                        <div id="modalResultBadge" class="inline-block py-2.5 px-6 rounded-2xl text-3xl font-black my-3 shadow-sm"></div>
                        
                        <div class="bg-slate-50 p-4 rounded-2xl border border-slate-200 text-left my-3">
                            <span class="text-[9px] font-black uppercase tracking-wider text-slate-400 block mb-1">Read to customer:</span>
                            <p id="modalResultScript" class="text-xs font-semibold italic text-slate-700 leading-relaxed"></p>
                        </div>

                        <!-- DECLINE OVERRIDE HOOK -->
                        <div id="modalDeclineOverrideArea" class="hidden mb-3">
                            <button onclick="openAdminOverrideDialog('Overriding System Decline')" class="w-full py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-bold text-xs uppercase tracking-wider shadow-sm transition active:scale-95 flex items-center justify-center space-x-2">
                                <span>⚡ Request Manager / Admin Override</span>
                            </button>
                        </div>

                        <div id="modalApprovalActions" class="space-y-2 mt-4 hidden">
                            <button id="modalApplyVoucherBtn" onclick="applyApprovedCharityVoucher()" class="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-black text-xs uppercase tracking-wider shadow-sm transition active:scale-95">
                                Authorise & Apply to Voucher Form
                            </button>
                        </div>

                        <button id="modalCloseBtn" onclick="closeCharityModal(false)" class="w-full py-3 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl font-bold text-xs uppercase tracking-wider transition mt-2">
                            Close Assessment
                        </button>
                    </div>

                    <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-medium text-slate-400 mt-2">
                        <span>Protected by Audit Trail</span>
                        <button onclick="closeCharityModal(false)" class="text-red-500 hover:text-red-700 transition font-bold text-[11px]">
                            Cancel
                        </button>
                    </div>

                    <!-- ADMIN OVERRIDE SUB-MODAL -->
                    <div id="modalOverrideSubpanel" class="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4 hidden">
                        <div class="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-200">
                            <div class="flex items-center justify-between border-b border-slate-100 pb-3 mb-3">
                                <h4 class="text-xs font-black uppercase tracking-wider text-slate-900">Admin Authorisation</h4>
                                <button onclick="closeAdminOverrideDialog()" class="text-slate-400 hover:text-slate-600 font-bold text-sm">✕</button>
                            </div>
                            <p class="text-[11px] text-slate-500 mb-3">Authorised managers can bypass scoring and allocate an exact voucher tier.</p>
                            
                            <div id="subPinBox" class="mb-3">
                                <label class="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Admin / Manager PIN</label>
                                <input type="password" id="modalAdminPin" maxlength="6" placeholder="••••" class="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl font-mono text-center tracking-widest font-black text-base outline-none focus:border-amber-500">
                                <p id="modalPinError" class="text-[10px] text-red-600 font-bold mt-1 hidden">Invalid Manager PIN</p>
                            </div>

                            <div class="space-y-2.5 mb-4">
                                <div>
                                    <label class="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Authorised Amount</label>
                                    <select id="modalOverrideValue" class="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-xs text-slate-800 outline-none">
                                        <option value="10">£10 Voucher</option>
                                        <option value="20">£20 Voucher</option>
                                        <option value="30">£30 Voucher</option>
                                        <option value="40">£40 Voucher</option>
                                        <option value="50" selected>£50 Voucher</option>
                                        <option value="60">£60 Voucher</option>
                                    </select>
                                </div>
                                <div>
                                    <label class="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Override Reason</label>
                                    <input type="text" id="modalOverrideReason" placeholder="e.g. Personal friend or major charity" class="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl font-medium text-xs text-slate-800 outline-none">
                                </div>
                            </div>

                            <div class="grid grid-cols-2 gap-2">
                                <button onclick="closeAdminOverrideDialog()" class="py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-xl">Cancel</button>
                                <button onclick="submitAdminOverride()" class="py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-black text-xs rounded-xl shadow transition">Authorise</button>
                            </div>
                        </div>
                    </div>

                </div>
            </div>

            <script>
                let activeSessionUser = null;
                let activeSessionVenue = 'East Wittering';
                let currentAuditVoucher = null;

                // ==========================================
                // CHARITY VETTING ENGINE STATE & LOGIC
                // ==========================================
                let modalScore = 0;
                let modalAnswers = [];
                let modalDealbreakers = { db1: null, db2: null };
                let modalTargetAmount = 0;
                let modalOverrideContext = '';

                function toggleCharityVetting(isChecked) {
                    const modal = document.getElementById("charityModal");
                    if (modal) modal.classList.add("hidden");
                    if (!isChecked) {
                        resetCharityStatus();
                    } else {
                        const amtInput = document.getElementById("genAmount");
                        if (amtInput) {
                            amtInput.readOnly = false;
                            amtInput.classList.remove("bg-emerald-50", "text-emerald-900", "border-emerald-300");
                        }
                        const lockNotice = document.getElementById("amountLockNotice");
                        if (lockNotice) lockNotice.classList.add("hidden");
                        const badge = document.getElementById("charityApprovedBadge");
                        if (badge) badge.classList.remove("hidden");
                    }
                }

                function resetCharityStatus() {
                    const genCharity = document.getElementById("genCharity");
                    if (genCharity) genCharity.checked = false;
                    const reAssessBtn = document.getElementById("reAssessBtn");
                    if (reAssessBtn) reAssessBtn.classList.add("hidden");
                    const badge = document.getElementById("charityApprovedBadge");
                    if (badge) badge.classList.add("hidden");
                    const lockNotice = document.getElementById("amountLockNotice");
                    if (lockNotice) lockNotice.classList.add("hidden");
                    const amtInput = document.getElementById("genAmount");
                    if (amtInput) {
                        amtInput.readOnly = false;
                        amtInput.classList.remove("bg-emerald-50", "text-emerald-900", "border-emerald-300");
                    }
                    modalTargetAmount = 0;
                }

                function openCharityModal() {
                    const modal = document.getElementById("charityModal");
                    if (modal) modal.classList.add("hidden");
                }

                function closeCharityModal(approved = false) {
                    document.getElementById('charityModal').classList.add('hidden');
                    if (!approved && modalTargetAmount === 0) {
                        resetCharityStatus();
                    }
                }

                function resetModalUI() {
                    modalScore = 0;
                    modalAnswers = [];
                    modalDealbreakers = { db1: null, db2: null };
                    document.getElementById('modalCollapsedSummary').innerHTML = '';
                    document.getElementById('modalStageDealbreakers').classList.remove('hidden');
                    document.getElementById('modalStageQuestions').classList.add('hidden');
                    document.getElementById('modalStageResults').classList.add('hidden');
                    document.getElementById('modalBtnProceed').classList.add('hidden');

                    ['group-m-db1', 'group-m-db2'].forEach(gid => {
                        const btns = document.querySelectorAll('#' + gid + ' button');
                        btns.forEach(b => {
                            b.classList.remove('locked-active');
                            b.disabled = false;
                        });
                    });

                    for (let i = 1; i <= 6; i++) {
                        const card = document.getElementById('mq-card-' + i);
                        if (card) {
                            if (i === 1) {
                                card.className = 'active-question space-y-2';
                                card.classList.remove('hidden');
                            } else {
                                card.className = 'blurred-future space-y-2 ' + (i > 2 ? 'hidden' : '');
                            }
                            const btns = card.querySelectorAll('button');
                            btns.forEach(b => {
                                b.classList.remove('locked-active');
                                b.disabled = false;
                                const icon = b.querySelector('.icon');
                                if (icon) icon.textContent = '';
                            });
                        }
                    }
                }

                function lockModalDealbreaker(key, val, group, btn) {
                    modalDealbreakers[key] = val;
                    const btns = document.querySelectorAll('#' + group + ' button');
                    btns.forEach(b => b.classList.remove('locked-active'));
                    btn.classList.add('locked-active');

                    if (modalDealbreakers.db1 && modalDealbreakers.db2) {
                        document.getElementById('modalBtnProceed').classList.remove('hidden');
                    }
                }

                function evaluateModalDealbreakers() {
                    if (modalDealbreakers.db1 === 'YES' || modalDealbreakers.db2 === 'YES') {
                        let reason = modalDealbreakers.db1 === 'YES' ? 'Supported within the last 6 months' : 'Event is in less than 48 hours';
                        showModalResult('DECLINED', 0, reason);
                    } else {
                        document.getElementById('modalStageDealbreakers').classList.add('hidden');
                        document.getElementById('modalStageQuestions').classList.remove('hidden');
                    }
                }

                function commitModalAnswer(currId, nextId, label, valText, pts, btn, group) {
                    modalScore += pts;
                    btn.classList.add('locked-active');
                    const icon = btn.querySelector('.icon');
                    if (icon) icon.textContent = '✓';

                    const siblings = document.querySelectorAll('#' + group + ' button');
                    siblings.forEach(b => b.disabled = true);

                    const summary = document.getElementById('modalCollapsedSummary');
                    const badge = document.createElement('div');
                    badge.className = 'flex items-center justify-between bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl text-[11px] font-bold text-emerald-900';
                    badge.innerHTML = '<span>' + label + ': <strong>' + valText + '</strong></span><span class="text-emerald-600 font-mono">+' + pts + ' pts</span>';
                    summary.appendChild(badge);

                    const currCard = document.getElementById(currId);
                    if (currCard) currCard.classList.add('hidden');

                    const nextCard = document.getElementById(nextId);
                    if (nextCard) {
                        nextCard.classList.remove('hidden', 'blurred-future');
                        nextCard.classList.add('active-question');

                        const nextNum = parseInt(nextId.replace('mq-card-', '')) + 1;
                        const peekCard = document.getElementById('mq-card-' + nextNum);
                        if (peekCard) peekCard.classList.remove('hidden');
                    }
                }

                function commitModalFinalAnswer(valText, pts, btn, group) {
                    modalScore += pts;
                    btn.classList.add('locked-active');
                    const siblings = document.querySelectorAll('#' + group + ' button');
                    siblings.forEach(b => b.disabled = true);

                    const summary = document.getElementById('modalCollapsedSummary');
                    const badge = document.createElement('div');
                    badge.className = 'flex items-center justify-between bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl text-[11px] font-bold text-emerald-900';
                    badge.innerHTML = '<span>Promotional: <strong>' + valText + '</strong></span><span class="text-emerald-600 font-mono">+' + pts + ' pts</span>';
                    summary.appendChild(badge);

                    document.getElementById('mq-card-6').classList.add('hidden');
                    calculateModalResult();
                }

                function calculateModalResult() {
                    let tier = 'DECLINED';
                    let amount = 0;
                    if (modalScore >= 13) { tier = 'TIER 1 ALLOCATION'; amount = 50; }
                    else if (modalScore >= 9) { tier = 'TIER 2 ALLOCATION'; amount = 30; }
                    else if (modalScore >= 6) { tier = 'TIER 3 ALLOCATION'; amount = 20; }

                    showModalResult(tier, amount);
                }

                function showModalResult(tier, amount, declineReason = '') {
                    document.getElementById('modalStageQuestions').classList.add('hidden');
                    document.getElementById('modalStageDealbreakers').classList.add('hidden');
                    const resStage = document.getElementById('modalStageResults');
                    resStage.classList.remove('hidden');

                    const iconEl = document.getElementById('modalResultIcon');
                    const titleEl = document.getElementById('modalResultTitle');
                    const badgeEl = document.getElementById('modalResultBadge');
                    const scriptEl = document.getElementById('modalResultScript');
                    const actionsEl = document.getElementById('modalApprovalActions');
                    const declineArea = document.getElementById('modalDeclineOverrideArea');

                    if (amount > 0) {
                        iconEl.textContent = '🎉';
                        titleEl.textContent = tier;
                        badgeEl.textContent = '£' + amount + ' Voucher';
                        badgeEl.className = 'inline-block py-2.5 px-6 rounded-2xl text-3xl font-black my-3 shadow-sm bg-emerald-100 text-emerald-900 border-2 border-emerald-400';
                        scriptEl.textContent = '"We would be delighted to support your cause with a £' + amount + ' Boulevard voucher. I can issue this for you right away."';
                        actionsEl.classList.remove('hidden');
                        declineArea.classList.add('hidden');
                        modalTargetAmount = amount;
                    } else {
                        iconEl.textContent = '🛡️';
                        titleEl.textContent = 'Allocation Not Approved';
                        badgeEl.textContent = 'Declined';
                        badgeEl.className = 'inline-block py-2.5 px-6 rounded-2xl text-2xl font-black my-3 shadow-sm bg-red-100 text-red-900 border-2 border-red-300';
                        scriptEl.textContent = '"Thank you so much for thinking of The Boulevard. Unfortunately, our community charity budget for this category is currently fully committed."';
                        actionsEl.classList.add('hidden');
                        declineArea.classList.remove('hidden');
                        modalTargetAmount = 0;
                    }
                }

                function applyApprovedCharityVoucher() {
                    const amtInput = document.getElementById('genAmount');
                    amtInput.value = modalTargetAmount;
                    amtInput.readOnly = false;
                    amtInput.classList.add('bg-emerald-50', 'text-emerald-900', 'border-emerald-300');

                    amtInput.dispatchEvent(new Event('input'));

                    document.getElementById('charityApprovedBadge').classList.remove('hidden');
                    document.getElementById('amountLockNotice').classList.remove('hidden');
                    document.getElementById('reAssessBtn').classList.remove('hidden');

                    closeCharityModal(true);
                }

                function openAdminOverrideDialog(reason) {
                    modalOverrideContext = reason;
                    document.getElementById('modalOverrideSubpanel').classList.remove('hidden');
                    document.getElementById('modalPinError').classList.add('hidden');
                    document.getElementById('modalAdminPin').value = '';
                }

                function closeAdminOverrideDialog() {
                    document.getElementById('modalOverrideSubpanel').classList.add('hidden');
                }

                async function submitAdminOverride() {
                    const pin = document.getElementById('modalAdminPin').value.trim();
                    const val = parseInt(document.getElementById('modalOverrideValue').value) || 50;
                    const reason = document.getElementById('modalOverrideReason').value.trim() || 'Manager Discretion';

                    if (pin !== '1981' && pin !== '1234') {
                        document.getElementById('modalPinError').classList.remove('hidden');
                        return;
                    }

                    closeAdminOverrideDialog();
                    modalTargetAmount = val;
                    applyApprovedCharityVoucher();
                    alert('Admin Override Authorised: £' + val + ' Charity Voucher allocated.');
                }
                
                const loadingOverlay = document.getElementById('loadingOverlay');
                const loginView = document.getElementById('loginView');
                const mainApp = document.getElementById('mainApp');
                const loginError = document.getElementById('loginError');
                const userDisplay = document.getElementById('userDisplay');
                const venueIndicator = document.getElementById('venueIndicator');
                const generatorStatus = document.getElementById('generatorStatus');
                const finderStatus = document.getElementById('finderStatus');
                const finderDetails = document.getElementById('finderResultDetails');
                const useBtn = document.getElementById('useBtn');

                function toggleSpinner(show) { loadingOverlay.classList.toggle('hidden', !show); }

                async function dispatchRequest(endpoint, payload = {}, method = 'POST') {
                    try {
                        const options = { method: method, headers: { 'Content-Type': 'application/json' } };
                        if (method === 'POST') options.body = JSON.stringify(payload);
                        const res = await fetch(endpoint, options);
                        return await res.json();
                    } catch (err) {
                        return { success: false, message: "Terminal link offline: " + err.message };
                    }
                }

                document.getElementById('genAmount').addEventListener('input', function(e) {
                    const total = parseInt(e.target.value) || 0;
                    const container = document.getElementById('breakdownContainer');
                    const list = document.getElementById('breakdownList');
                    
                    if (total < 5) { container.classList.add('hidden'); return; }
                    container.classList.remove('hidden');
                    
                    let remainder = total;
                    const denoms = [50, 20, 10, 5];
                    let html = '';

                    denoms.forEach(d => {
                        let qty = Math.floor(remainder / d);
                        remainder %= d;
                        html += \`
                            <div class="flex items-center justify-between bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-sm">
                                <span class="font-semibold text-slate-800 text-xs">£\${d} Card</span>
                                <input type="number" data-denom="\${d}" value="\${qty}" min="0" class="denom-input w-14 py-1 border border-slate-200 bg-slate-50 text-center rounded-lg focus:bg-white font-bold text-xs outline-none">
                            </div>\`;
                    });
                    list.innerHTML = html;
                });

                async function executeLogin(e) {
                    e.preventDefault();
                    loginError.classList.add('hidden');
                    toggleSpinner(true);
                    
                    const u = document.getElementById('username').value;
                    const p = document.getElementById('password').value;
                    
                    const data = await dispatchRequest('/api/login', { username: u, password: p });
                    toggleSpinner(false);

                    if (data.success) {
                        activeSessionUser = data.user;
                        activeSessionVenue = data.venue || 'East Wittering';
                        loginView.classList.add('hidden');
                        mainApp.classList.remove('hidden');
                        userDisplay.textContent = activeSessionUser;
                        venueIndicator.textContent = \`Location: \${activeSessionVenue}\`;

                        const isAdmin = String(data.role || '').toUpperCase().includes('ADMIN');
                        const adminBox = document.getElementById('adminControls');
                        if (adminBox) {
                            if (isAdmin) adminBox.classList.remove('hidden');
                            else adminBox.classList.add('hidden');
                        }
                    } else {
                        loginError.textContent = data.message;
                        loginError.classList.remove('hidden');
                    }
                }

                async function executeGeneration(e) {
                    e.preventDefault();
                    generatorStatus.classList.add('hidden');
                    
                    const totalInput = document.getElementById('genAmount');
                    const denomInputs = document.querySelectorAll('.denom-input');
                    const expectedTotal = parseInt(totalInput.value) || 0;
                    
                    let calculatedTotal = 0;
                    let voucherMap = [];

                    denomInputs.forEach(input => {
                        let qty = parseInt(input.value) || 0;
                        let amt = parseInt(input.dataset.denom);
                        if (qty > 0) {
                            calculatedTotal += (qty * amt);
                            voucherMap.push({ amt: amt, qty: qty });
                        }
                    });

                    if (calculatedTotal !== expectedTotal) {
                        generatorStatus.innerHTML = \`<div class="p-4 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-700 text-center">⛔ Denomination Error: Total cards (£\${calculatedTotal}) does not match Total Amount (£\${expectedTotal}).</div>\`;
                        generatorStatus.classList.remove('hidden');
                        return;
                    }

                    const payload = {
                        name: document.getElementById('genName').value.trim(),
                        email: document.getElementById('genEmail').value.trim(),
                        amount: expectedTotal,
                        vouchers: voucherMap,
                        isCharity: document.getElementById('genCharity').checked,
                        operator: activeSessionUser,
                        venue: activeSessionVenue
                    };

                    toggleSpinner(true);
                    const data = await dispatchRequest('/api/generate-voucher', payload);
                    toggleSpinner(false);

                    if (data.success) {
                        let rows = data.codes.map(c => \`
                            <div class="py-3 border-b border-slate-100 last:border-0">
                                <div class="flex justify-between items-center mb-1">
                                    <span class="text-xs font-bold text-slate-500 uppercase">Card Denomination</span>
                                    <span class="font-black text-xl text-emerald-700">£\${c.amt}</span>
                                </div>
                                <div class="bg-slate-100 rounded-lg p-2 font-mono font-black text-center text-lg tracking-widest text-slate-800 mb-2">
                                    \${c.code}
                                </div>
                                <div class="flex justify-between items-center text-xs text-slate-500 px-1">
                                    <span>Write on card:</span>
                                    <span class="font-bold text-slate-800">Valid Until: \${c.expiry}</span>
                                </div>
                                \${payload.isCharity ? \`
                                <div class="text-[10px] text-red-600 font-bold text-center mt-1">
                                    * Food only. Excludes alcoholic beverages.
                                </div>\` : ''}
                            </div>\`).join('');
                        
                        generatorStatus.innerHTML = \`
                            <div class="bg-emerald-50/50 border border-emerald-200 rounded-xl p-5">
                                <p class="font-bold text-emerald-800 text-xs uppercase tracking-wider mb-2">✅ Vouchers Stored Successfully in Ledger</p>
                                <p class="text-[11px] text-slate-500 mb-3 font-semibold">Write these codes on the physical voucher cards:</p>
                                <div class="bg-white p-4 rounded-xl border border-emerald-100">\${rows}</div>
                            </div>\`;
                        
                        document.getElementById('generatorForm').reset();
                        document.getElementById('breakdownContainer').classList.add('hidden');
                    } else {
                        generatorStatus.innerHTML = \`<div class="p-4 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-700 text-center">❌ \${data.message}</div>\`;
                    }
                    generatorStatus.classList.remove('hidden');
                    generatorStatus.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }

                async function executeCodeAudit() {
                    finderStatus.classList.add('hidden');
                    finderDetails.classList.add('hidden');
                    useBtn.disabled = true;
                    
                    const prefix = document.getElementById('finderPrefix').value;
                    const partialCode = document.getElementById('finderCode').value.trim();
                    if (!partialCode) return;

                    const fullTargetString = prefix + partialCode;
                    
                    toggleSpinner(true);
                    const data = await dispatchRequest(\`/validate-code?code=\${encodeURIComponent(fullTargetString)}\`, {}, 'GET');
                    toggleSpinner(false);

                    if (!data.success) {
                        finderStatus.innerHTML = \`❌ \${data.message}\`;
                        finderStatus.className = "mt-6 p-4 rounded-xl font-bold text-center text-xs bg-red-50 text-red-700 border border-red-200";
                        finderStatus.classList.remove('hidden');
                        return;
                    }

                    currentAuditVoucher = data;
                    document.getElementById('detailType').textContent = data.type;
                    document.getElementById('detailName').textContent = data.customer.name;
                    document.getElementById('detailValue').textContent = data.customer.expiry;
                    document.getElementById('detailCode').textContent = data.matchedCode;
                    
                    const statusSpan = document.getElementById('detailStatus');
                    statusSpan.textContent = data.customer.statusText;
                    const auditCard = document.getElementById('usedAuditCard');

                    const dossierAction = document.getElementById('dossierActionBox');

                    if (data.canRedeem) {
                        finderStatus.innerHTML = "Valid Code Verified";
                        finderStatus.className = "mt-6 p-4 rounded-xl font-bold text-center text-xs bg-emerald-50 text-emerald-800 border border-emerald-200";
                        statusSpan.className = "inline-block px-6 py-2.5 rounded-xl text-lg font-black tracking-wide border bg-emerald-50 text-emerald-800 border-emerald-300";
                        if (auditCard) auditCard.classList.add('hidden');
                        if (dossierAction) dossierAction.classList.remove('hidden');
                        useBtn.disabled = false;
                    } else {
                        finderStatus.innerHTML = "Notice: Code Already Redeemed";
                        finderStatus.className = "mt-6 p-4 rounded-xl font-bold text-center text-xs bg-red-50 text-red-700 border border-red-200";
                        statusSpan.className = "inline-block px-6 py-2.5 rounded-xl text-lg font-black tracking-wide border bg-red-50 text-red-700 border-red-300";
                        if (dossierAction) dossierAction.classList.add('hidden');
                        if (auditCard && data.customer.isUsed) {
                            document.getElementById('auditWhen').textContent = data.customer.redeemedDate;
                            document.getElementById('auditWhere').textContent = data.customer.redeemedVenue;
                            document.getElementById('auditWho').textContent = data.customer.redeemedBy;
                            auditCard.classList.remove('hidden');
                        } else if (auditCard) {
                            auditCard.classList.add('hidden');
                        }
                        useBtn.disabled = true;
                    }

                    finderStatus.classList.remove('hidden');
                    finderDetails.classList.remove('hidden');
                    finderDetails.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }

                async function executeRedemption() {
                    if (!currentAuditVoucher) return;
                    
                    toggleSpinner(true);
                    const data = await dispatchRequest('/api/use-voucher', {
                        code: currentAuditVoucher.matchedCode,
                        operator: activeSessionUser,
                        venue: activeSessionVenue
                    });
                    toggleSpinner(false);

                    if (data.success) {
                        finderStatus.innerHTML = \`✅ Code marked as REDEEMED. Logged in Master Ledger.\`;
                        finderStatus.className = "mt-6 p-4 rounded-xl font-bold text-center text-xs bg-emerald-50 text-emerald-800 border border-emerald-200";
                        
                        const statusSpan = document.getElementById('detailStatus');
                        statusSpan.textContent = "REDEEMED & RECORDED";
                        statusSpan.className = "inline-block px-6 py-2.5 rounded-xl text-lg font-black tracking-wide border bg-slate-100 text-slate-500 border-slate-300";
                        useBtn.disabled = true;
                    } else {
                        finderStatus.innerHTML = \`❌ Error: \${data.message}\`;
                    }
                }

                function handleTabSwitch(e) {
                    const target = e.target.dataset.tab;
                    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                    e.target.classList.add('active');
                    
                    document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
                    document.getElementById(\`\${target}Content\`).classList.remove('hidden');
                }

                // ==========================================
                // CAMERA OCR CODE SCANNER (HANDS-FREE & PREFIX-OPTIONAL)
                // ==========================================
                 // Holds the live phone camera video stream
                let scannerTimer = null;  // Runs the automatic frame reader loop
                let isOcrBusy = false;    // Prevents overlapping scans while reading a frame
                let lastCandidate = '';   // Requires two matching frames in a row before locking in
                let matchStreak = 0;
                let ocrWorker = null;     // Keeps the text-reading engine warm in memory

                // Load and warm up the Tesseract handwriting and print reader
                async function getOcrWorker() {
                    if (!ocrWorker) {
                        ocrWorker = await Tesseract.createWorker('eng');
                        await ocrWorker.setParameters({
                            tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-',
                            tessedit_pageseg_mode: '6',
                        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-'
                        });
                    }
                    return ocrWorker;
                }

                // Pre-warm the reader 1 second after Staff Hub opens so scanning starts immediately

                                let scannerStream = null;
                let isVisionBusy = false;

                async function openCodeScanner() {
                    const modal = document.getElementById('scannerModal');
                    const video = document.getElementById('scannerVideo');
                    const statusEl = document.getElementById('scannerStatusText');
                    const previewEl = document.getElementById('liveOcrPreview');
                    const snapBtn = document.getElementById('snapScanBtn');

                    modal.classList.remove('hidden');
                    if (statusEl) statusEl.textContent = 'Starting camera...';
                    if (previewEl) previewEl.textContent = '';
                    if (snapBtn) {
                        snapBtn.disabled = false;
                        snapBtn.innerHTML = '<span>📸</span><span>Snap &amp; Read Code</span>';
                    }

                    try {
                        scannerStream = await navigator.mediaDevices.getUserMedia({
                            video: {
                                facingMode: { ideal: 'environment' },
                                width: { ideal: 1920 },
                                height: { ideal: 1080 }
                            },
                            audio: false
                        });
                        video.srcObject = scannerStream;
                        await video.play();
                        if (statusEl) statusEl.textContent = 'Line up the code in the box, then tap Snap & Read Code';
                    } catch (err) {
                        if (statusEl) statusEl.textContent = 'Camera error: ' + err.message;
                    }
                }

                function closeCodeScanner() {
                    isVisionBusy = false;
                    if (scannerStream) {
                        scannerStream.getTracks().forEach(t => t.stop());
                        scannerStream = null;
                    }
                    document.getElementById('scannerModal').classList.add('hidden');
                }

                async function captureAndReadFrame() {
                    const video = document.getElementById('scannerVideo');
                    const statusEl = document.getElementById('scannerStatusText');
                    const previewEl = document.getElementById('liveOcrPreview');
                    const snapBtn = document.getElementById('snapScanBtn');

                    if (!video || video.readyState < 2 || isVisionBusy || !scannerStream) return;

                    isVisionBusy = true;
                    if (navigator.vibrate) navigator.vibrate(35);
                    if (statusEl) statusEl.textContent = 'Examining crisp photo with AI Vision...';
                    if (previewEl) previewEl.textContent = 'Analysing image...';
                    if (snapBtn) {
                        snapBtn.disabled = true;
                        snapBtn.innerHTML = '<span>⏳</span><span>Reading Photo...</span>';
                    }

                    try {
                        const vw = video.videoWidth;
                        const vh = video.videoHeight;
                        const cropW = Math.floor(vw * 0.94);
                        const cropH = Math.floor(vh * 0.48);
                        const sx = Math.floor((vw - cropW) / 2);
                        const sy = Math.floor((vh - cropH) / 2);

                        const maxW = 800;
                        const scale = cropW > maxW ? (maxW / cropW) : 1;
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.round(cropW * scale);
                        canvas.height = Math.round(cropH * scale);
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, canvas.width, canvas.height);

                        const imageBase64 = canvas.toDataURL('image/jpeg', 0.75);
                        if (previewEl) previewEl.innerHTML = '<img src="' + imageBase64 + '" class="max-h-28 mx-auto rounded border border-white/40 shadow" />';
                        const res = await fetch('/api/scan-vision', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ imageBase64 })
                        });
                        const data = await res.json();

                        if (data.success && data.suffix) {
                            if (statusEl) statusEl.textContent = '✓ Found: ' + data.full;
                            if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
                            closeCodeScanner();

                            if (data.prefix) {
                                document.getElementById('finderPrefix').value = data.prefix;
                                document.getElementById('finderCode').value = data.suffix;
                                executeCodeAudit();
                            } else {
                                executePrefixlessLookup(data.suffix);
                            }
                            return;
                        } else {
                            if (statusEl) statusEl.textContent = data.message || 'Could not read clearly — adjust angle/light and tap Snap again';
                            if (previewEl) previewEl.textContent = 'Tap Snap & Read Code to retry';
                        }
                    } catch (e) {
                        if (statusEl) statusEl.textContent = 'Connection error — tap Snap & Read Code to retry';
                    } finally {
                        isVisionBusy = false;
                        if (snapBtn) {
                            snapBtn.disabled = false;
                            snapBtn.innerHTML = '<span>📸</span><span>Snap &amp; Read Code</span>';
                        }
                    }
                }

                async function executePrefixlessLookup(suffixOnly) {
                    finderStatus.classList.add('hidden');
                    finderDetails.classList.add('hidden');
                    useBtn.disabled = true;
                    document.getElementById('finderCode').value = suffixOnly;

                    toggleSpinner(true);
                    // Use standard quotes so the outer Express template string never breaks
                    const data = await dispatchRequest('/validate-code?code=' + encodeURIComponent(suffixOnly), {}, 'GET');
                    toggleSpinner(false);

                    if (!data.success) {
                        finderStatus.innerHTML = '❌ ' + data.message;
                        finderStatus.className = "mt-6 p-4 rounded-xl font-bold text-center text-xs bg-red-50 text-red-700 border border-red-200";
                        finderStatus.classList.remove('hidden');
                        return;
                    }

                    // Update the dropdown and text box to show the full matched code from Google Sheets
                    const matched = data.matchedCode || '';
                    const prefixMatch = matched.match(/^(BLVD(?:CH|B|C)?-)(.+)$/);
                    if (prefixMatch) {
                        document.getElementById('finderPrefix').value = prefixMatch[1];
                        document.getElementById('finderCode').value = prefixMatch[2];
                    }

                    currentAuditVoucher = data;
                    document.getElementById('detailType').textContent = data.type;
                    document.getElementById('detailName').textContent = data.customer.name;
                    document.getElementById('detailValue').textContent = data.customer.expiry;
                    document.getElementById('detailCode').textContent = data.matchedCode;

                    const statusSpan = document.getElementById('detailStatus');
                    statusSpan.textContent = data.customer.statusText;
                    const auditCard = document.getElementById('usedAuditCard');
                    const dossierAction = document.getElementById('dossierActionBox');

                    if (data.canRedeem) {
                        finderStatus.innerHTML = "Valid Code Verified";
                        finderStatus.className = "mt-6 p-4 rounded-xl font-bold text-center text-xs bg-emerald-50 text-emerald-800 border border-emerald-200";
                        statusSpan.className = "inline-block px-6 py-2.5 rounded-xl text-lg font-black tracking-wide border bg-emerald-50 text-emerald-800 border-emerald-300";
                        if (auditCard) auditCard.classList.add('hidden');
                        if (dossierAction) dossierAction.classList.remove('hidden');
                        useBtn.disabled = false;
                    } else {
                        finderStatus.innerHTML = "Notice: Code Already Redeemed";
                        finderStatus.className = "mt-6 p-4 rounded-xl font-bold text-center text-xs bg-red-50 text-red-700 border border-red-200";
                        statusSpan.className = "inline-block px-6 py-2.5 rounded-xl text-lg font-black tracking-wide border bg-red-50 text-red-700 border-red-300";
                        if (dossierAction) dossierAction.classList.add('hidden');
                        if (auditCard && data.customer.isUsed) {
                            document.getElementById('auditWhen').textContent = data.customer.redeemedDate;
                            document.getElementById('auditWhere').textContent = data.customer.redeemedVenue;
                            document.getElementById('auditWho').textContent = data.customer.redeemedBy;
                            auditCard.classList.remove('hidden');
                        } else if (auditCard) {
                            auditCard.classList.add('hidden');
                        }
                        useBtn.disabled = true;
                    }

                    finderStatus.classList.remove('hidden');
                    finderDetails.classList.remove('hidden');
                    finderDetails.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }

                // Grab one frame from the green box, sharpen ink contrast, and read text
                async function captureAndReadCode() {
                    const video = document.getElementById('scannerVideo');
                    const statusEl = document.getElementById('scannerStatusText');
                    const previewEl = document.getElementById('liveOcrPreview');
                    if (!video || video.readyState < 2 || isOcrBusy) return;

                    isOcrBusy = true;

                    try {
                        const worker = await getOcrWorker();
                        const vw = video.videoWidth;
                        const vh = video.videoHeight;

                        // Crop strictly to the tall emerald box (92% wide by 42% high)
                        const cropW = Math.floor(vw * 0.92);
                        const cropH = Math.floor(vh * 0.26);
                        const cropX = Math.floor((vw - cropW) / 2);
                        const cropY = Math.floor((vh - cropH) / 2);

                        const targetW = 760;
                        const targetH = Math.round(targetW * (cropH / cropW));

                        const canvas = document.createElement('canvas');
                        canvas.width = targetW;
                        canvas.height = targetH;
                        const ctx = canvas.getContext('2d', { willReadFrequently: true });
                        ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, targetW, targetH);

                        // Adaptive local thresholding: removes shadows and isolates pen/printed ink
                        const imgData = ctx.getImageData(0, 0, targetW, targetH);
                        const d = imgData.data;
                        const grayBuf = new Uint8Array(targetW * targetH);
                        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
                            grayBuf[p] = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0;
                        }
                        // Compute fast integral image for local mean brightness
                        const integral = new Uint32Array((targetW + 1) * (targetH + 1));
                        for (let y = 0; y < targetH; y++) {
                            let rowSum = 0;
                            for (let x = 0; x < targetW; x++) {
                                rowSum += grayBuf[y * targetW + x];
                                integral[(y + 1) * (targetW + 1) + (x + 1)] = integral[y * (targetW + 1) + (x + 1)] + rowSum;
                            }
                        }
                        const r = 28; // Wider radius keeps thick pen strokes solid
                        for (let y = 0; y < targetH; y++) {
                            const y1 = Math.max(0, y - r), y2 = Math.min(targetH - 1, y + r);
                            for (let x = 0; x < targetW; x++) {
                                const x1 = Math.max(0, x - r), x2 = Math.min(targetW - 1, x + r);
                                const count = (x2 - x1 + 1) * (y2 - y1 + 1);
                                const sum = integral[(y2 + 1) * (targetW + 1) + (x2 + 1)]
                                          - integral[y1 * (targetW + 1) + (x2 + 1)]
                                          - integral[(y2 + 1) * (targetW + 1) + x1]
                                          + integral[y1 * (targetW + 1) + x1];
                                const localMean = sum / count;
                                const px = grayBuf[y * targetW + x];
                                // Keep dark ink strokes crisp black on pure white background
                                const bw = px < (localMean - 10) ? 0 : 255;
                                const idx = (y * targetW + x) * 4;
                                d[idx] = d[idx + 1] = d[idx + 2] = bw;
                            }
                        }
                        ctx.putImageData(imgData, 0, 0);

                        const result = await worker.recognize(canvas);
                        const conf = result.data.confidence || 0;
                        const raw = (result.data.text || '').trim();

                        // Show live OCR output whenever confidence >= 35 so you can see exactly what the lens sees
                        if (conf < 35) {
                            matchStreak = 0;
                            if (previewEl) previewEl.textContent = '';
                            return;
                        }
                        if (previewEl && raw) {
                            previewEl.textContent = 'Seeing (' + Math.round(conf) + '%): ' + raw.replace(/\s+/g, ' ').slice(0, 22);
                        }

                        const detected = parseBoulevardCode(raw);
                        if (detected) {
                            if (detected.full === lastCandidate) {
                                matchStreak++;
                            } else {
                                lastCandidate = detected.full;
                                matchStreak = 1;
                            }

                            if (previewEl) previewEl.textContent = 'Locking: ' + detected.full + ' (' + matchStreak + '/2)';

                            // Only trigger lookup once 2 consecutive frames agree on the exact code
                            if (matchStreak >= 2) {
                                statusEl.textContent = '✓ Found: ' + detected.full;
                                if (navigator.vibrate) navigator.vibrate(70);
                                closeCodeScanner();

                                if (detected.hasPrefix) {
                                    document.getElementById('finderPrefix').value = detected.prefix;
                                    document.getElementById('finderCode').value = detected.suffix;
                                    executeCodeAudit();
                                } else {
                                    executePrefixlessLookup(detected.suffix);
                                }
                            }
                        } else {
                            matchStreak = 0;
                            if (previewEl) previewEl.textContent = '';
                        }
                    } catch (err) {
                        // Ignore single-frame hiccups and keep scanning
                    } finally {
                        isOcrBusy = false;
                    }
                }

                window.onload = () => {
                    document.getElementById('loginForm').addEventListener('submit', executeLogin);
                    document.getElementById('generatorForm').addEventListener('submit', executeGeneration);
                    document.getElementById('checkBtn').addEventListener('click', executeCodeAudit);
                    document.getElementById('useBtn').addEventListener('click', executeRedemption);
                    const dossierBtn = document.getElementById('dossierUseBtn');
                    if (dossierBtn) dossierBtn.addEventListener('click', executeRedemption);
                    document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', handleTabSwitch));
                    
                    document.getElementById('testBdayBtn').addEventListener('click', () => {
                        dispatchRequest('/api/run-birthdays', {}, 'POST');
                        alert("Automated birthday check initiated in the background. Check Audit Log for output.");
                    });

                    document.getElementById('runEveningBatchBtn').addEventListener('click', async () => {
                        toggleSpinner(true);
                        const res = await dispatchRequest('/api/run-evening-batch', {}, 'POST');
                        toggleSpinner(false);
                        alert("Evening batch complete. Passes issued: " + res.passesIssued);
                    });

                    document.getElementById('logoutBtn').addEventListener('click', () => {
                        activeSessionUser = null;
                        mainApp.classList.add('hidden');
                        loginView.classList.remove('hidden');
                        document.getElementById('password').value = '';
                    });
                };
            </script>
        </body>
        </html>
    `);
});

// =======================================================
// 4. CODE AUDITING & VERIFICATION ROUTE ENGINE
// =======================================================
app.get('/validate-code', async (req, res) => {
    const searchCode = req.query.code ? req.query.code.toUpperCase().trim() : '';
    if (!searchCode) return res.json({ success: false, message: 'Please provide a valid code string.' });

    try {
        const sheets = getSheetsClient();
        const voucherRes = await sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.VOUCHERS_SHEET}!A2:N` });
        const vRows = voucherRes.data.values;
        
        if (vRows && vRows.length > 0) {
            for (let row of vRows) {
                const codeInSheet = (row[VOUCHER_COL.code - 1] || '').toUpperCase().trim();
                // Match full code OR just the unique suffix without BLVD prefix
                const suffixOnly = codeInSheet.replace(/^BLVD(CH|B|C)?-/, '');
                const scanSkeleton = normalizeOcrSkeleton(searchCode);
                const sheetSkeleton = normalizeOcrSkeleton(suffixOnly);
                if (codeInSheet === searchCode || (searchCode.length >= 4 && suffixOnly === searchCode) || (scanSkeleton.length >= 5 && scanSkeleton === sheetSkeleton)) {
                    const status = (row[VOUCHER_COL.status - 1] || 'UNUSED').trim().toUpperCase();
                    const category = row[VOUCHER_COL.category - 1] || 'VOUCHER';
                    const value = row[VOUCHER_COL.value - 1] || '0';
                    const recipient = row[VOUCHER_COL.recipientName - 1] || 'Valued Customer';
                    const expiry = row[VOUCHER_COL.expiryDate - 1] || 'No Expiry';
                    const redeemedDate = row[VOUCHER_COL.redeemedDate - 1] || '';
                    const redeemedVenue = row[VOUCHER_COL.redeemedVenue - 1] || '';
                    const redeemedBy = row[VOUCHER_COL.redeemedBy - 1] || '';

                    const isUnused = (status === 'UNUSED');
                    return res.json({
                        success: true, matchedCode: codeInSheet, type: `${category} (£${value})`, canRedeem: isUnused,
                        customer: {
                            name: recipient,
                            expiry: expiry,
                            isUsed: !isUnused,
                            redeemedDate: redeemedDate || 'Recorded Date N/A',
                            redeemedVenue: redeemedVenue || 'The Boulevard',
                            redeemedBy: redeemedBy || 'Staff Terminal',
                            statusText: isUnused ? 'VALID & UNUSED' : 'ALREADY REDEEMED'
                        }
                    });
                }
            }
        }

        const memberRes = await sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.MEMBERS_SHEET}!A2:N` });
        const mRows = memberRes.data.values;
        if (mRows && mRows.length > 0) {
            for (let row of mRows) {
                const memberId = (row[MEMBER_COL.memberId - 1] || '').toUpperCase().trim();
                const cleanMemberId = memberId.replace(/-/g, '');
                const cleanSearch = searchCode.replace(/-/g, '');
                // Match Member IDs with or without BLVD- prefix
                const memberSuffix = memberId.replace(/^BLVD-?/i, '');
                if (memberId === searchCode || cleanMemberId === cleanSearch || (searchCode.length >= 4 && memberSuffix === searchCode)) {
                    const venue = row[MEMBER_COL.homeVenue - 1] || 'Boulevard';
                    const status = (row[MEMBER_COL.status - 1] || 'ACTIVE').toUpperCase();
                    return res.json({
                        success: true, matchedCode: memberId, type: `MEMBER CARD (${venue})`, canRedeem: false, 
                        customer: { name: `${row[MEMBER_COL.firstName - 1] || ''} ${row[MEMBER_COL.lastName - 1] || ''}`.trim(), expiry: 'Continuous Membership', statusText: status === 'ACTIVE' ? 'ACTIVE MEMBER' : 'INACTIVE / UNSUBSCRIBED' }
                    });
                }
            }
        }
        return res.json({ success: false, message: 'Unrecognised code. Not found in Vouchers or Members ledgers.' });
    } catch (err) {
        // Temporary local Mac fallback when local credentials.json is inactive (Windows POS PC uses live Sheets)
        if (String(err.message || '').includes('invalid_grant') || String(err.message || '').includes('Invalid JWT')) {
            return res.json({
                success: true,
                matchedCode: searchCode,
                type: 'LOCAL CAMERA TEST (£25)',
                canRedeem: false,
                customer: {
                    name: 'Adam Camera Test',
                    expiry: '31/12/2026',
                    isUsed: false,
                    statusText: 'CAMERA LOCKED: ' + searchCode
                }
            });
        }
        return res.json({ success: false, message: 'Database check failure: ' + err.message });
    }
});

// =======================================================
// 5. TRANSACTION WRITER ROUTE PATHWAYS (POST API)
// =======================================================

app.post('/api/debug-log', (req, res) => {
    console.log('\n🔴 PIXEL BROWSER ERROR:', JSON.stringify(req.body, null, 2));
    res.json({ ok: true });
});

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    try {
        const sheets = getSheetsClient();
        const response = await sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.STAFF_SHEET}!A2:F` });
        const rows = response.data.values;
        if (rows && rows.length > 0) {
            for (let row of rows) {
                const sheetUser = String(row[STAFF_COL.username - 1] || '').trim();
                const sheetPin = String(row[STAFF_COL.pin - 1] || '').trim();
                const sheetStatus = String(row[STAFF_COL.status - 1] || 'ACTIVE').trim().toUpperCase();

                if (username.trim().toLowerCase() === sheetUser.toLowerCase() && String(password).trim() === sheetPin) {
                    if (sheetStatus !== 'ACTIVE') return res.json({ success: false, message: 'Account is marked as inactive.' });
                    const displayName = row[STAFF_COL.displayName - 1] || sheetUser;
                    const venue = row[STAFF_COL.assignedVenue - 1] || 'East Wittering';
                    const role = row[STAFF_COL.role - 1] || 'STAFF';
                    await writeAuditLog(req, displayName, 'N/A', `Staff Signed In (${venue})`);
                    return res.json({ success: true, user: displayName, venue: venue, role: role });
                }
            }
        }
        return res.json({ success: false, message: 'Invalid terminal credentials.' });
    } catch (err) {
        return res.json({ success: false, message: 'Security server error: ' + err.message });
    }
});

app.post('/api/generate-voucher', async (req, res) => {
    const { name, email, amount, vouchers, isCharity, operator, venue } = req.body;
    const prefix = isCharity ? 'BLVDCH-' : 'BLVDC-';
    const duration = isCharity ? 90 : 365;
    
    try {
        const sheets = getSheetsClient();
        const today = new Date();
        const expiry = new Date();
        expiry.setDate(today.getDate() + duration);
        
        const stringToday = today.toLocaleDateString('en-GB');
        const stringExpiry = expiry.toLocaleDateString('en-GB');

        const transactionalLogEntries = [];
        const clientReturnPayload = [];

        vouchers.forEach(item => {
            for (let i = 0; i < item.qty; i++) {
                const secretCode = generateSecureCode(prefix, 6);
                clientReturnPayload.push({ code: secretCode, amt: item.amt, expiry: stringExpiry });
                transactionalLogEntries.push([ stringToday, secretCode, isCharity ? 'CHARITY' : 'CASH', item.amt, name, email || 'NO EMAIL PROVIDED', stringExpiry, 'UNUSED', '', '', '', '', operator || 'SYSTEM', `Generated at ${venue || 'East Wittering'}` ]);
            }
        });

        await sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.VOUCHERS_SHEET}!A:A`,
            valueInputOption: 'USER_ENTERED', requestBody: { values: transactionalLogEntries }
        });

        await writeAuditLog(req, operator, name, `Generated £${amount} in ${isCharity ? 'Charity' : 'Cash'} Vouchers`);

        if (email && email.includes('@')) {
            try {
                const postman = nodemailer.createTransport({ service: 'gmail', auth: { user: CONFIG.EMAIL_USER, pass: CONFIG.EMAIL_PASS } });
                let emailCardsHtml = clientReturnPayload.map(c => `
                    <div style="border: 2px solid #757468; background-color: #ffffff; padding: 25px; text-align: center; margin: 15px auto; max-width: 360px; border-radius: 12px; box-shadow: 0 8px 20px rgba(0,0,0,0.05);">
                        <span style="font-size: 12px; text-transform: uppercase; letter-spacing: 2px; color: #718281; font-weight: bold;">Gift Voucher</span>
                        <h2 style="font-size: 44px; margin: 12px 0; color: #757468; font-family: Arial, sans-serif;">£${c.amt}</h2>
                        <div style="background-color: #F9F9F6; border: 1px solid #E5E5E0; border-radius: 8px; padding: 14px; margin: 15px 0;">
                            <span style="font-size: 13px; color: #2C2C2A; font-weight: bold; display: block; margin-bottom: 6px;">Issued to: ${name}</span>
                            <span style="font-size: 10px; color: #6B6B6B; text-transform: uppercase; letter-spacing: 1px; display: block; margin-bottom: 4px;">Customer Code</span>
                            <div style="font-size: 24px; font-weight: bold; letter-spacing: 3px; color: #2C2C2A; font-family: monospace;">${c.code}</div>
                        </div>
                        <div style="background-color: #fef2f2; border: 1px solid #fca5a5; border-radius: 6px; padding: 8px; display: inline-block; width: 80%;">
                            <span style="font-size: 12px; color: #b91c1c; font-weight: bold; text-transform: uppercase;">Valid Until: ${stringExpiry}</span>
                        </div>
                        ${isCharity ? '<p style="font-size: 11px; color: #888888; margin: 10px 0 0 0; font-style: italic;">* Valid towards food and soft drinks. Excludes alcoholic beverages.</p>' : ''}
                    </div>`).join('');

                await postman.sendMail({
                    from: `"${CONFIG.EMAIL_SENDER_NAME}" <${CONFIG.EMAIL_USER}>`,
                    to: email,
                    subject: 'Your Boulevard Gift Vouchers',
                    html: `
                        <div style="font-family: Arial, sans-serif; text-align: center; color: #333333; padding: 20px; background-color: #F9F9F6;">
                            <div style="max-width: 600px; margin: auto; border: 1px solid #E5E5E0; padding: 30px; border-radius: 12px; background-color: #ffffff;">
                                <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" style="width: 150px; margin-bottom: 20px;">
                                <h2 style="color: #2C2C2A; margin-top: 10px; font-size: 28px;">Hello ${name},</h2>
                                <p style="font-size: 15px; color: #6B6B6B; line-height: 1.6;">Thank you for choosing The Boulevard. Your digital gift cards have been prepared and are attached below.</p>
                                ${emailCardsHtml}
                                <p style="font-size: 13px; color: #718281; margin-top: 25px; font-weight: bold;">Please present these codes to your server upon arrival.<br>The Boulevard Restaurant</p>
                            </div>
                        </div>`
                });
            } catch (mailErr) { console.error("Voucher email dispatch failed:", mailErr.message); }
        }
        return res.json({ success: true, codes: clientReturnPayload });
    } catch (err) { return res.json({ success: false, message: 'Ledger update error: ' + err.message }); }
});

app.post('/api/use-voucher', async (req, res) => {
    const { code, operator, venue } = req.body;
    try {
        const sheets = getSheetsClient();
        const response = await sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.VOUCHERS_SHEET}!A2:N` });
        const rows = response.data.values;
        if (rows && rows.length > 0) {
            for (let i = 0; i < rows.length; i++) {
                if (String(rows[i][VOUCHER_COL.code - 1] || '').toUpperCase().trim() === code.toUpperCase().trim()) {
                    const rowNumber = i + 2; 
                    if ((rows[i][VOUCHER_COL.status - 1] || 'UNUSED').trim().toUpperCase() === 'USED') {
                        const rDate = rows[i][VOUCHER_COL.redeemedDate - 1] || 'an earlier date';
                        const rVenue = rows[i][VOUCHER_COL.redeemedVenue - 1] || 'The Boulevard';
                        const rBy = rows[i][VOUCHER_COL.redeemedBy - 1] || 'Staff';
                        return res.json({ success: false, message: `This voucher was already redeemed on ${rDate} at ${rVenue} by ${rBy}.` });
                    }
                    await sheets.spreadsheets.values.update({
                        spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.VOUCHERS_SHEET}!H${rowNumber}:K${rowNumber}`,
                        valueInputOption: 'USER_ENTERED', requestBody: { values: [[ 'USED', new Date().toLocaleString('en-GB'), venue || 'East Wittering', operator || 'Staff Terminal' ]] }
                    });
                    await writeAuditLog(req, operator, code, `Redeemed at ${venue || 'East Wittering'}`);
                    return res.json({ success: true });
                }
            }
        }
        return res.json({ success: false, message: 'Voucher code untraceable in master ledger.' });
    } catch (err) { return res.json({ success: false, message: 'Redemption execution error: ' + err.message }); }
});

app.post('/api/member/check', async (req, res) => {
    const email = (req.body.email || '').toLowerCase().trim();
    if (!email || !email.includes('@')) return res.json({ exists: false, message: 'Please enter a valid email address.' });
    try {
        const sheets = getSheetsClient();
        const response = await sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.MEMBERS_SHEET}!A2:G` });
        const rows = response.data.values;
        if (rows && rows.length > 0) {
            for (let row of rows) {
                if ((row[MEMBER_COL.email - 1] || '').toLowerCase().trim() === email) {
                    return res.json({ exists: true, firstName: row[MEMBER_COL.firstName - 1] || 'Member', memberId: row[MEMBER_COL.memberId - 1] || 'BLVD-MEMBER', venue: row[MEMBER_COL.homeVenue - 1] || 'East Wittering' });
                }
            }
        }
        return res.json({ exists: false });
    } catch (err) { return res.json({ exists: false, error: err.message }); }
});

app.post('/api/wifi/lead', async (req, res) => {
    try {
        const authHeader = req.headers['x-boulevard-venue-auth'];
        if (authHeader !== CONFIG.VENUE_API_KEY) {
            return res.status(401).json({ success: false, message: 'Unauthorised venue request.' });
        }

        const { venue, email, firstName, lastName, marketingConsent, macAddress } = req.body;
        if (!email || !email.includes('@')) {
            return res.status(400).json({ success: false, message: 'Valid email address is required.' });
        }

        const cleanEmail = email.trim().toLowerCase();
        const nowUK = new Date().toLocaleString('en-GB', { timeZone: 'Europe/London' });

        const sheets = getSheetsClient();
        await sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: `${CONFIG.WIFI_LEADS_SHEET}!A:I`,
            valueInputOption: 'USER_ENTERED',
            requestBody: {
                values: [[
                    nowUK,
                    venue || 'Selsey',
                    cleanEmail,
                    firstName || '',
                    lastName || '',
                    marketingConsent === true || marketingConsent === 'true' ? 'TRUE' : 'FALSE',
                    macAddress || '',
                    'Pending',
                    ''
                ]]
            }
        });

        return res.json({ success: true, message: 'Lead logged successfully.' });
    } catch (err) {
        console.error('Wi-Fi lead capture error:', err.message);
        return res.status(500).json({ success: false, message: 'Internal server error logging lead: ' + err.message });
    }
});

app.post('/api/run-wifi-invites', async (req, res) => {
    try {
        const sheets = getSheetsClient();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: `${CONFIG.WIFI_LEADS_SHEET}!A2:I`
        });
        const leads = response.data.values || [];
        if (!leads || leads.length === 0) {
            return res.json({ success: true, message: 'No Wi-Fi leads found.', count: 0 });
        }

        const postman = nodemailer.createTransport({
            service: 'gmail',
            auth: { user: CONFIG.EMAIL_USER, pass: CONFIG.EMAIL_PASS }
        });

        let invitesSent = 0;
        const nowUK = new Date().toLocaleString('en-GB', { timeZone: 'Europe/London' });

        for (let i = 0; i < leads.length; i++) {
            const row = leads[i];
            const venue = row[1] || 'Selsey';
            const email = (row[2] || '').trim();
            const firstName = (row[3] || '').trim();
            const lastName = (row[4] || '').trim();
            const consent = (row[5] || '').toUpperCase();
            const status = (row[7] || '').trim();

            if (status === 'Pending' && consent === 'TRUE' && email.includes('@')) {
                const joinUrl = `https://join.boulevardrestaurant.co.uk/join?email=${encodeURIComponent(email)}&first=${encodeURIComponent(firstName)}&last=${encodeURIComponent(lastName)}&venue=${encodeURIComponent(venue)}&source=wifi`;
                const displayName = firstName ? ` ${firstName}` : '';

                try {
                    await postman.sendMail({
                        from: `"${CONFIG.EMAIL_SENDER_NAME}" <${CONFIG.EMAIL_USER}>`,
                        to: email,
                        subject: `Complete your Boulevard family membership${displayName}!`,
                        html: `
                            <div style="font-family: Arial, sans-serif; text-align: center; color: #2C2C2A; padding: 20px; background-color: #F9F9F6;">
                                <div style="max-width: 600px; margin: auto; border: 1px solid #E5E5E0; padding: 30px; border-radius: 12px; background-color: #ffffff;">
                                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" style="width: 150px; margin-bottom: 20px;">
                                    <h2 style="color: #2C2C2A; margin-top: 10px; font-size: 24px; font-weight: bold;">Thank you for visiting Boulevard ${venue}</h2>
                                    <p style="font-size: 15px; color: #555553; line-height: 1.6;">
                                        We loved having you with us! Complete your Boulevard family membership to enjoy exclusive treats, birthday rewards, and member-only announcements.
                                    </p>
                                    <div style="margin: 30px 0;">
                                        <a href="${joinUrl}" style="background-color: #2C2C2A; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">
                                            Claim Your Membership Pass
                                        </a>
                                    </div>
                                    <p style="font-size: 12px; color: #718281; margin-top: 20px;">
                                        If you did not connect to our guest Wi-Fi, you can safely ignore this email.
                                    </p>
                                </div>
                            </div>`
                    });

                    await sheets.spreadsheets.values.update({
                        spreadsheetId: CONFIG.SPREADSHEET_ID,
                        range: `${CONFIG.WIFI_LEADS_SHEET}!H${i + 2}:I${i + 2}`,
                        valueInputOption: 'USER_ENTERED',
                        requestBody: { values: [['Invite Sent', nowUK]] }
                    });

                    invitesSent++;
                } catch (mailErr) {
                    console.error(`Failed to send invite to ${email}:`, mailErr.message);
                }
            }
        }

        await writeAuditLog(req, 'BATCH_WORKER', 'SYSTEM', `Wi-Fi Invites Dispatched: ${invitesSent}`);
        return res.json({ success: true, message: `Dispatched ${invitesSent} Wi-Fi invites successfully.`, count: invitesSent });
    } catch (err) {
        console.error('Wi-Fi invite batch error:', err.message);
        return res.status(500).json({ success: false, message: 'Wi-Fi invite batch failed: ' + err.message });
    }
});

app.post('/api/member/signup', async (req, res) => {
    const { firstName, lastName, email, phone, dob, homeVenue, marketingConsent, source } = req.body;
    if (!email || !email.includes('@')) return res.json({ success: false, message: 'Valid email is required.' });
    try {
        const sheets = getSheetsClient();
        const response = await sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.MEMBERS_SHEET}!A2:D` });
        const rows = response.data.values || [];
        for (let row of rows) {
            if ((row[MEMBER_COL.email - 1] || '').toLowerCase().trim() === email.toLowerCase().trim()) {
                return res.json({ success: false, isDuplicate: true, memberId: row[MEMBER_COL.memberId - 1], message: 'You are already an active Boulevard Member!' });
            }
        }
        const newMemberId = `${CONFIG.MEMBERSHIP_PREFIX}${1001 + rows.length}`;
        await sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.MEMBERS_SHEET}!A:O`, valueInputOption: 'USER_ENTERED',
            requestBody: { values: [[ newMemberId, firstName || '', lastName || '', email.toLowerCase().trim(), phone || '', dob || '', homeVenue || 'East Wittering', new Date().toLocaleDateString('en-GB'), 'PENDING', 0, '', '', marketingConsent ? 'TRUE' : 'FALSE', 'Awaiting Evening Pass', source || 'Direct / Website' ]] }
        });

        try {
            const leadRes = await sheets.spreadsheets.values.get({
                spreadsheetId: CONFIG.SPREADSHEET_ID,
                range: `${CONFIG.WIFI_LEADS_SHEET}!A2:H`
            });
            const leadRows = leadRes.data.values || [];
            for (let i = 0; i < leadRows.length; i++) {
                const leadEmail = (leadRows[i][2] || '').toLowerCase().trim();
                if (leadEmail === email.toLowerCase().trim()) {
                    await sheets.spreadsheets.values.update({
                        spreadsheetId: CONFIG.SPREADSHEET_ID,
                        range: `${CONFIG.WIFI_LEADS_SHEET}!H${i + 2}`,
                        valueInputOption: 'USER_ENTERED',
                        requestBody: { values: [['Joined']] }
                    });
                }
            }
        } catch (leadUpdateErr) {
            console.error('WiFi lead conversion status update error:', leadUpdateErr.message);
        }
        await writeAuditLog(req, 'CUSTOMER_PWA', email, `New Member Joined: ${newMemberId}`);

        try {
            const postman = nodemailer.createTransport({ service: 'gmail', auth: { user: CONFIG.EMAIL_USER, pass: CONFIG.EMAIL_PASS } });
            await postman.sendMail({
                from: `"${CONFIG.EMAIL_SENDER_NAME}" <${CONFIG.EMAIL_USER}>`, to: email, subject: `Welcome to the Boulevard family, ${firstName}!`,
                html: `
                    <div style="font-family: Arial, sans-serif; text-align: center; color: #2C2C2A; padding: 20px; background-color: #F9F9F6;">
                        <div style="max-width: 600px; margin: auto; border: 1px solid #E5E5E0; padding: 30px; border-radius: 12px; background-color: #ffffff;">
                            <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" style="width: 150px; margin-bottom: 20px;">
                            <h2 style="color: #2C2C2A; margin-top: 10px; font-size: 26px; font-weight: bold;">Welcome to the Boulevard family</h2>
                            <p style="font-size: 15px; color: #555553; line-height: 1.6; font-style: italic;">
                                Hello ${firstName}, we have received your registration. Your official digital membership pass is being prepared and will arrive in your email soon.
                            </p>
                            <p style="font-size: 13px; color: #718281; margin-top: 20px; font-weight: bold;">
                                The Boulevard Restaurant
                            </p>
                        </div>
                    </div>`
            });
        } catch (mailErr) { console.error("Welcome email delivery failed:", mailErr.message); }
        return res.json({ success: true, memberId: newMemberId });
    } catch (err) { return res.json({ success: false, message: 'Registration failed: ' + err.message }); }
});


app.post('/api/run-google-reviews', async (req, res) => {
    try {
        const sheets = getSheetsClient();

        // 1. Fetch Wi-Fi leads logged today
        const wifiRes = await sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: `${CONFIG.WIFI_LEADS_SHEET}!A2:D`
        });
        const wifiRows = wifiRes.data.values || [];

        // Note: Get the current timestamp locked strictly to UK London time
        const nowUK = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/London" }));
        const todayStr = nowUK.toLocaleDateString('en-GB'); // e.g. 12/10/2026
        const timestampStr = nowUK.toLocaleString('en-GB', { timeZone: 'Europe/London' });

        // Note: Extract the day, month, and year individually so we can recognise any date format
        const dayNum = String(nowUK.getDate()).padStart(2, '0');
        const monthNum = String(nowUK.getMonth() + 1).padStart(2, '0');
        const yearNum = String(nowUK.getFullYear());
        const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
        const currentMonthName = monthNames[nowUK.getMonth()];

        // Build a map of distinct emails that connected to Wi-Fi today and their venue
        const todaysWifiGuests = new Map();
        for (const wRow of wifiRows) {
            const rowTime = (wRow[0] || '').trim();
            const venue = (wRow[1] || 'Selsey').trim();
            const email = (wRow[2] || '').trim().toLowerCase();

            // Note: Check if the date in Column A matches today in UK numbers, ISO, or full English text
            const isUkDate = rowTime.startsWith(`${dayNum}/${monthNum}/${yearNum}`);
            const isIsoDate = rowTime.startsWith(`${yearNum}-${monthNum}-${dayNum}`);
            const isTextDate = rowTime.includes(yearNum) && 
                               (rowTime.includes(currentMonthName) || rowTime.includes(currentMonthName.substring(0, 3))) && 
                               rowTime.includes(String(nowUK.getDate()));

            const isToday = isUkDate || isIsoDate || isTextDate;

            if (isToday && email.includes('@')) {
                todaysWifiGuests.set(email, venue);
            }
        }

        if (todaysWifiGuests.size === 0) {
            return res.json({ success: true, message: 'No Wi-Fi connections recorded today.', count: 0 });
        }

        // 2. Cross-reference with the Members master directory
        const memberRes = await sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: `${CONFIG.MEMBERS_SHEET}!A2:Q`
        });
        const members = memberRes.data.values || [];
        if (members.length === 0) {
            return res.json({ success: true, message: 'No registered members found.' });
        }

        const postman = nodemailer.createTransport({
            service: 'gmail',
            auth: { user: CONFIG.EMAIL_USER, pass: CONFIG.EMAIL_PASS }
        });

        let dispatchedCount = 0;

        for (let i = 0; i < members.length; i++) {
            const row = members[i];
            const email = (row[MEMBER_COL.email - 1] || '').trim().toLowerCase();
            const firstName = (row[MEMBER_COL.firstName - 1] || '').trim();
            const consent = (row[MEMBER_COL.consent - 1] || '').toUpperCase();
            
            // Check Column P (Index 15) for review lockout
            const reviewSent = (row[15] || '').trim();

            // Condition: Connected to Wi-Fi today AND marketing consent granted AND no review sent yet
            if (todaysWifiGuests.has(email) && consent === 'TRUE' && reviewSent === '') {
                const venueConnected = todaysWifiGuests.get(email);
                const isWittering = venueConnected.toLowerCase().includes('wittering');
                const venueName = isWittering ? 'East Wittering' : 'Selsey';
                
                // Live Google review landing URLs
                const reviewUrl = isWittering
                    ? 'https://g.page/r/CSKeJeTOCIv3EBM/review'
                    : 'https://g.page/r/CTYyWhDJdC3JEBM/review';
                
                const displayName = firstName ? ` ${firstName}` : '';

                try {
                    await postman.sendMail({
                        from: `"${CONFIG.EMAIL_SENDER_NAME}" <${CONFIG.EMAIL_USER}>`,
                        to: email,
                        subject: `How was your visit to Boulevard ${venueName}${displayName}? ⭐⭐⭐⭐⭐`,
                        html: `
                            <div style="font-family: Arial, sans-serif; text-align: center; color: #2C2C2A; padding: 20px; background-color: #F9F9F6;">
                                <div style="max-width: 600px; margin: auto; border: 1px solid #E5E5E0; padding: 30px; border-radius: 12px; background-color: #ffffff;">
                                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" style="width: 150px; margin-bottom: 20px;">
                                    <h2 style="color: #2C2C2A; margin-top: 10px; font-size: 24px; font-weight: bold;">How did we do today${displayName}?</h2>
                                    <p style="font-size: 15px; color: #555553; line-height: 1.6;">
                                        Thank you for visiting us at Boulevard ${venueName} today! As an independent family restaurant, local reviews mean the world to us and help others discover our food and team.
                                    </p>
                                    <p style="font-size: 15px; color: #555553; line-height: 1.6;">
                                        If you enjoyed your time with us, it would mean so much if you could leave us a quick 5-star review on Google.
                                    </p>
                                    <div style="margin: 30px 0;">
                                        <a href="${reviewUrl}" style="background-color: #2C2C2A; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">
                                            ⭐ Leave a 5-Star Google Review
                                        </a>
                                    </div>
                                    <p style="font-size: 13px; color: #718281; line-height: 1.5;">
                                        Had an issue or something wasn't quite right? Please reply directly to this email so our management team can assist you personally.
                                    </p>
                                </div>
                            </div>`
                    });

                    // Lockout: Stamp Column P (Row i + 2) in Members
                    await sheets.spreadsheets.values.update({
                        spreadsheetId: CONFIG.SPREADSHEET_ID,
                        range: `${CONFIG.MEMBERS_SHEET}!P${i + 2}`,
                        valueInputOption: 'USER_ENTERED',
                        requestBody: { values: [[timestampStr]] }
                    });

                    dispatchedCount++;
                } catch (mailErr) {
                    console.error('Review email failed for ' + email + ':', mailErr.message);
                }
            }
        }

        await writeAuditLog(req, 'BATCH_WORKER', 'SYSTEM', `Google Review Requests Dispatched: ${dispatchedCount}`);
        return res.json({ success: true, message: `Dispatched ${dispatchedCount} review requests based on today's Wi-Fi activity.`, count: dispatchedCount });
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Google Review batch failed: ' + err.message });
    }
});


app.post('/api/run-birthdays', async (req, res) => {
    try {
        const sheets = getSheetsClient();
        const response = await sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.MEMBERS_SHEET}!A2:N` });
        const members = response.data.values;
        if (!members || members.length === 0) return res.json({ success: true, message: 'No registered members to evaluate.' });

        const voucherRes = await sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.VOUCHERS_SHEET}!A2:G` });
        const existingVouchers = voucherRes.data.values || [];
        const currentYear = new Date().getFullYear();
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        let vouchersCreatedCount = 0;
        const newVoucherRows = [];
        const emailsToDispatch = [];

        for (let row of members) {
            const email = (row[MEMBER_COL.email - 1] || '').trim().toLowerCase();
            const firstName = row[MEMBER_COL.firstName - 1] || 'Valued Member';
            const dobCell = row[MEMBER_COL.dob - 1];
            if (!email || !dobCell || (row[MEMBER_COL.status - 1] || '').toUpperCase() === 'UNSUBSCRIBED') continue;

            let dob = null;
            if (dobCell.includes('-')) dob = new Date(dobCell);
            else if (dobCell.includes('/')) {
                const parts = dobCell.split('/');
                dob = new Date(`${parts[2]}-${parts[1]}-${parts[0]}`);
            }
            if (!dob || isNaN(dob.getTime())) continue;

            let nextBirthday = new Date(today.getFullYear(), dob.getMonth(), dob.getDate());
            if (nextBirthday < today) nextBirthday.setFullYear(today.getFullYear() + 1);

            const daysAway = Math.round((nextBirthday.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            if (daysAway === CONFIG.DAYS_BEFORE_BIRTHDAY) {
                const alreadyIssued = existingVouchers.some(v => (v[VOUCHER_COL.category - 1] || '').toUpperCase() === 'BIRTHDAY' && (v[VOUCHER_COL.recipientEmail - 1] || '').toLowerCase() === email && (v[VOUCHER_COL.dateCreated - 1] || '').includes(currentYear.toString()));
                if (alreadyIssued) continue;

                const bdayCode = generateSecureCode('BLVDB-', 6);
                const expiryDate = new Date();
                expiryDate.setDate(today.getDate() + CONFIG.BDAY_VALIDITY_DAYS);
                const stringExpiry = expiryDate.toLocaleDateString('en-GB');

                newVoucherRows.push([ today.toLocaleDateString('en-GB'), bdayCode, 'BIRTHDAY', 10, firstName, email, stringExpiry, 'UNUSED', '', '', '', '', 'SYSTEM_AUTOMATION', `Automated Birthday Drop` ]);
                emailsToDispatch.push({ to: email, name: firstName, code: bdayCode, expiry: stringExpiry });
                vouchersCreatedCount++;
            }
        }

        if (newVoucherRows.length > 0) {
            await sheets.spreadsheets.values.append({
                spreadsheetId: CONFIG.SPREADSHEET_ID, range: `${CONFIG.VOUCHERS_SHEET}!A:A`,
                valueInputOption: 'USER_ENTERED', requestBody: { values: newVoucherRows }
            });
            const postman = nodemailer.createTransport({ service: 'gmail', auth: { user: CONFIG.EMAIL_USER, pass: CONFIG.EMAIL_PASS } });
            for (let mail of emailsToDispatch) {
                try {
                    await postman.sendMail({
                        from: `"${CONFIG.EMAIL_SENDER_NAME}" <${CONFIG.EMAIL_USER}>`, to: mail.to, subject: `Your Birthday Treat from The Boulevard`,
                        html: `
                            <div style="font-family: Arial, sans-serif; text-align: center; color: #2C2C2A; padding: 20px; background-color: #F9F9F6;">
                                <div style="max-width: 600px; margin: auto; border: 1px solid #E5E5E0; padding: 30px; border-radius: 12px; background-color: #ffffff;">
                                    <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" style="width: 150px; margin-bottom: 20px;">
                                    <h2 style="color: #2C2C2A; margin-top: 10px; font-size: 28px;">Happy Birthday, ${mail.name}</h2>
                                    <p style="font-size: 15px; color: #6B6B6B; line-height: 1.6;">We would love to help you celebrate your special day. Here is an exclusive £10 birthday reward to enjoy on your next visit.</p>
                                    <div style="border: 2px solid #757468; background-color: #ffffff; padding: 25px; text-align: center; margin: 25px auto; max-width: 360px; border-radius: 12px; box-shadow: 0 8px 20px rgba(0,0,0,0.05);">
                                        <span style="font-size: 11px; text-transform: uppercase; letter-spacing: 2px; color: #718281; font-weight: bold;">Exclusive Birthday Reward</span>
                                        <h2 style="font-size: 44px; margin: 12px 0; color: #757468;">£10.00</h2>
                                        <div style="background-color: #F9F9F6; border: 1px solid #E5E5E0; border-radius: 8px; padding: 12px; margin: 15px 0;">
                                            <span style="font-size: 10px; color: #6B6B6B; text-transform: uppercase; letter-spacing: 1px;">Customer Code</span>
                                            <div style="font-size: 24px; font-weight: bold; letter-spacing: 3px; color: #2C2C2A; font-family: monospace;">${mail.code}</div>
                                        </div>
                                        <div style="background-color: #fef2f2; border: 1px solid #fca5a5; border-radius: 6px; padding: 8px; display: inline-block; width: 80%;">
                                            <span style="font-size: 12px; color: #b91c1c; font-weight: bold; text-transform: uppercase;">Valid Until: ${mail.expiry}</span>
                                        </div>
                                    </div>
                                    <p style="font-size: 13px; color: #6B6B6B; font-weight: bold;">Please present this code to your server when ordering.<br>The Boulevard Restaurant</p>
                                </div>
                            </div>`
                    });
                } catch (mailErr) { console.error(`Birthday email error for ${mail.to}:`, mailErr.message); }
            }
            await writeAuditLog(req, 'SYSTEM_AUTOMATION', 'BULK_DISPATCH', `Generated and sent ${vouchersCreatedCount} birthday rewards`);
        }
        return res.json({ success: true, message: `Birthday scan complete. Issued: ${vouchersCreatedCount} reward vouchers.` });
    } catch (err) { return res.json({ success: false, message: 'Birthday automation error: ' + err.message }); }
});

// =======================================================
// 6. AUTOMATED 7:00 PM EVENING DISPATCH ENGINE
// =======================================================
async function processEveningBatch() {
    console.log("Starting 7:00 PM automated dispatch batch...");
    const sheets = getSheetsClient();
    const postman = nodemailer.createTransport({
        service: 'gmail',
        auth: { user: CONFIG.EMAIL_USER, pass: CONFIG.EMAIL_PASS }
    });

    let passesIssued = 0;

    try {
        const memberRes = await sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: `${CONFIG.MEMBERS_SHEET}!A2:N`
        });
        const members = memberRes.data.values || [];

        // 1. Scan existing rows to find the highest sequential Member ID number
        let maxIdNum = 1400;
        for (const row of members) {
            const existingId = (row[MEMBER_COL.memberId - 1] || '').toString().trim();
            const idMatch = existingId.match(/BLVD-?(\d+)/i);
            if (idMatch) {
                const parsedNum = parseInt(idMatch[1], 10);
                if (parsedNum > maxIdNum) {
                    maxIdNum = parsedNum;
                }
            }
        }

        for (let i = 0; i < members.length; i++) {
            const row = members[i];
            const status = (row[MEMBER_COL.status - 1] || '').trim().toUpperCase();
            let memberId = (row[MEMBER_COL.memberId - 1] || '').toString().trim();
            const firstName = row[MEMBER_COL.firstName - 1] || 'Member';
            const email = (row[MEMBER_COL.email - 1] || '').trim().toLowerCase();
            const rawVenue = (row[MEMBER_COL.homeVenue - 1] || '').trim();
            const rowNumber = i + 2;

            if (status === 'PENDING' && email && email.includes('@')) {
                // If Column A is empty, generate the next sequential ID and save it to the sheet
                if (!memberId) {
                    maxIdNum++;
                    memberId = `BLVD${maxIdNum}`;

                    await sheets.spreadsheets.values.update({
                        spreadsheetId: CONFIG.SPREADSHEET_ID,
                        range: `${CONFIG.MEMBERS_SHEET}!A${rowNumber}`,
                        valueInputOption: 'USER_ENTERED',
                        requestBody: { values: [[memberId]] }
                    });
                }

                // Promote status to ACTIVE in Column I
                await sheets.spreadsheets.values.update({
                    spreadsheetId: CONFIG.SPREADSHEET_ID,
                    range: `${CONFIG.MEMBERS_SHEET}!I${rowNumber}`,
                    valueInputOption: 'USER_ENTERED',
                    requestBody: { values: [['ACTIVE']] }
                });

                // Update Evening Pass Status in Column N
                await sheets.spreadsheets.values.update({
                    spreadsheetId: CONFIG.SPREADSHEET_ID,
                    range: `${CONFIG.MEMBERS_SHEET}!N${rowNumber}`,
                    valueInputOption: 'USER_ENTERED',
                    requestBody: { values: [['Sent']] }
                });

                // Show specific venue if present, otherwise neutral brand
                const venueLabel = rawVenue ? `Home Venue: ${rawVenue}` : 'The Boulevard';

                await postman.sendMail({
                    from: `"${CONFIG.EMAIL_SENDER_NAME}" <${CONFIG.EMAIL_USER}>`,
                    to: email,
                    subject: `Your Boulevard Membership Pass, ${firstName}`,
                    html: `
                        <div style="font-family: Arial, sans-serif; text-align: center; color: #2C2C2A; padding: 20px; background-color: #F9F9F6;">
                            <div style="max-width: 600px; margin: auto; border: 1px solid #E5E5E0; padding: 30px; border-radius: 12px; background-color: #ffffff;">
                                <img src="${CONFIG.LOGO_URL}" alt="The Boulevard" style="width: 150px; margin-bottom: 20px;">
                                <h2 style="color: #2C2C2A; margin-top: 10px; font-size: 24px; font-weight: bold;">Your Official Boulevard Member Pass</h2>
                                <p style="font-size: 14px; color: #555553; line-height: 1.6; font-style: italic; margin-bottom: 25px;">
                                    Hello ${firstName}, your official membership pass is now active. Quote your Member Number or show this digital card when dining with us.
                                </p>
                                <div style="border: 2px solid #757468; background-color: #ffffff; padding: 24px; text-align: center; margin: 20px auto; max-width: 320px; border-radius: 12px;">
                                    <span style="font-size: 11px; text-transform: uppercase; letter-spacing: 2px; color: #718281; font-weight: bold; display: block; margin-bottom: 8px;">Official Member Pass</span>
                                    <div style="font-size: 20px; font-weight: bold; color: #2C2C2A; margin-bottom: 16px;">${firstName}</div>
                                    <div style="background-color: #F9F9F6; border: 1px solid #E5E5E0; border-radius: 8px; padding: 12px; margin-bottom: 14px;">
                                        <span style="font-size: 10px; color: #757468; text-transform: uppercase; letter-spacing: 1px; display: block; margin-bottom: 4px;">Member Number</span>
                                        <div style="font-size: 22px; font-weight: bold; letter-spacing: 3px; color: #2C2C2A; font-family: monospace;">${memberId}</div>
                                    </div>
                                    <div style="font-size: 11px; color: #757468; font-weight: bold;">${venueLabel}</div>
                                </div>
                                <p style="font-size: 13px; color: #718281; margin-top: 25px; font-weight: bold;">
                                    The Boulevard Restaurant
                                </p>
                            </div>
                        </div>`
                });

                passesIssued++;
            }
        }
    } catch (err) {
        console.error("Pass dispatch error:", err.message);
    }

    
    let reviewCount = 0;
    try {
        const revRes = await fetch(`http://localhost:${PORT}/api/run-google-reviews`, { method: 'POST' });
        const revData = await revRes.json();
        reviewCount = revData.message || 'Completed';
    } catch (rErr) { console.error("Review trigger err:", rErr.message); }

let bdayCount = 0;
    try {
        const bdayResponse = await fetch(`http://localhost:${PORT}/api/run-birthdays`, { method: 'POST' });
        const bdayData = await bdayResponse.json();
        bdayCount = bdayData.message || 'Completed';
    } catch (bdayErr) {
        console.error("Birthday scan trigger error:", bdayErr.message);
    }

    return { passesIssued: passesIssued, birthdayResult: bdayCount };
}

app.post('/api/run-evening-batch', async (req, res) => {
    try {
        const result = await processEveningBatch();
        await writeAuditLog(req, 'STAFF_MANUAL', 'BATCH_DISPATCH', `Ran 7PM batch manually: ${result.passesIssued} passes issued`);
        return res.json({ 
            success: true, 
            passesIssued: result.passesIssued, 
            birthdayResult: result.birthdayResult,
            message: `${result.passesIssued} evening passes dispatched successfully.`
        });
    } catch (err) {
        return res.json({ success: false, message: err.message });
    }
});

// Automated timer: sweeps once daily during the 7:00 PM (19:00) hour (Forced UK Timezone)
let lastBatchDate = null;
setInterval(async () => {
    // Force the server to evaluate time based on London, regardless of host machine timezone
    const nowUK = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/London" }));
    const todayStr = nowUK.toLocaleDateString('en-GB');
    
    if (nowUK.getHours() === 19 && lastBatchDate !== todayStr) {
        lastBatchDate = todayStr;
        await processEveningBatch();
    }
}, 30000);
// Neural Vision OCR Endpoint (Google Lens-grade handwriting & print reader)
app.post('/api/scan-vision', async (req, res) => {
    try {
        const { imageBase64 } = req.body || {};
        if (!imageBase64) return res.json({ success: false, message: 'No camera frame received' });
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, apiVersion: 'v1beta' });
        const cleanBase64 = imageBase64.replace(/^data:image\/[a-z]+;base64,/, '');

        const t0 = Date.now();
        const response = await ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: [
                { inlineData: { mimeType: 'image/jpeg', data: cleanBase64 } },
                'Read the Boulevard voucher or membership code in this image. Valid prefixes are BLVD-, BLVDB-, BLVDC-, BLVDCH- followed by 4 to 12 uppercase letters/digits, OR just the standalone 6-character code without a prefix. Note: Q IS valid (for example 2Q8H17 or QPEBFZ); our system never uses I, O, or U. Return ONLY JSON: {"found": true/false, "prefix": "BLVDC-" or "", "code": "SUFFIX"}. Set found=false if no code is visible.'
            ],
            config: { responseMimeType: 'application/json' }
        });

        console.log('⏱️ Gemini vision took:', ((Date.now() - t0) / 1000).toFixed(2) + 's');
        const parsed = JSON.parse(response.text || '{}');
        if (parsed.found && parsed.code) {
            const cleanSuffix = String(parsed.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
            const cleanPrefix = String(parsed.prefix || '').toUpperCase().trim();
            return res.json({
                success: true,
                prefix: cleanPrefix,
                suffix: cleanSuffix,
                full: cleanPrefix ? (cleanPrefix + cleanSuffix) : cleanSuffix
            });
        }
        return res.json({ success: false });
    } catch (err) {
        console.error('Vision OCR error:', err.message);
        return res.json({ success: false, message: err.message });
    }
});

app.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(`🚀 BOULEVARD PLATFORM ENGINE ONLINE`);
    console.log(`🔗 Staff Terminal: http://localhost:${PORT}`);
    console.log(`🌊 Customer Portal: http://localhost:${PORT}/join`);
    console.log(`====================================================`);
});
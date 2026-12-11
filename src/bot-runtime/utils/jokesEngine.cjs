const axios = require('axios');
const { resolveBotFunLanguage, detectExplicitLanguageArg } = require('./regionLanguage.cjs');

const JOKE_API_URL = 'https://v2.jokeapi.dev/joke/Any?safe-mode';
const OFFICIAL_JOKE_API_URL = 'https://official-joke-api.appspot.com/random_joke';

const MAX_HISTORY_PER_CHAT = 40;
const seenByChat = new Map();

const URGLISH_JOKES = [
  'Teacher: "Agar tumhare paas 100 rupees hain aur 50 gir jayen to kya bachega?"\nStudent: "Sir, ghar ja kar ammi ki chappal!" 😂',
  'Dost: "Yar meri zindagi me sukoon kyun nahi hai?"\nMain: "Kyunke tum raat 3 baje reels dekh kar subah 8 baje uthne ka alarm lagate ho!" 📱😂',
  'Ammi: "Mobile rakh do, aankhein kharab ho jayengi!"\nMain: "Ammi, padhai kar raha hun."\nAmmi: "To phir has kyun rahe ho, math ki book me comedy likhi hai?" 🤣',
  'Doctor: "Aapko aaram ki zaroorat hai, yeh neend ki goliyan hain."\nMareez: "Yeh kab khani hain?"\nDoctor: "Aap ne nahi, aapki biwi ko khilani hain!" 😂',
  'Wife: "Suno, agar main kho gayi to tum kya karoge?"\nHusband: "Newspaper me ad dunga."\nWife: "Kya likhoge?"\nHusband: "Jahan bhi ho, khush raho!" 🤣',
  'Boss: "Tum late kyun aaye ho?"\nEmployee: "Sir, khwab me football match chal raha tha, extra time ho gaya!" ⚽😂',
  'Dost: "Bhai mere phone ki battery bohat jaldi khatam ho jati hai."\nMain: "Bhai 100% par nikaal kar 14 ghante lagatar chalao ge to phone nahi, transformer bhi thak jaye!" 🔋🤣',
  'Pappu: "Papa, kya aap andhere me sign kar sakte ho?"\nPapa: "Haan beta, kyun?"\nPappu: "To light band kar ke mere report card par sign kar dein!" 📝😂',
  'Interviewer: "Aapki sabse badi kamzori kya hai?"\nCandidate: "Sir, sach bolna."\nInterviewer: "Ye to achi baat hai!"\nCandidate: "Mujhe fark nahi padta aap kya sochte hain!" 💀😂',
  'Rishtedar: "Beta aage kya socha hai?"\nMain: "Uncle bas chai khatam kar ke kamre me chala jaunga." ☕🤣',
  'Student: "Sir, kya kisi ko us kaam ki saza milni chahiye jo usne kiya hi nahi?"\nTeacher: "Bilkul nahi!"\nStudent: "Shukar hai sir, maine homework nahi kiya!" 📚😂',
  'Dost: "Yar aaj kal kisi par bharosa nahi raha."\nMain: "Kya hua?"\nDost: "Khud alarm 6 baje ka lagaya tha, khud hi 6:01 par band kar ke so gaya!" ⏰🤣',
  'Chai lover logic: "Garmi bohat zyada hai... chal aik garam chai ho jaye, garmi ko garmi kaat ti hai!" ☕😂',
  'Abba: "Beta tumhara dost itne ache marks laata hai, us se kuch seekho."\nBeta: "Abba uski ammi usay pocket money bhi 5000 deti hain, aap bhi uske abba se kuch seekhein!" 💸🤣',
  'Gym Day 1: "Aaj se body banani hai, chicken aur oats hi khaunga!"\nGym Day 3: "Yar aik plate biryani se kuch nahi hota, kal se pakka diet!" 🍛😂',
  'Ladka: "Tumhare bina meri zindagi adhoori hai."\nLadki: "Aww kitne sweet ho!"\nLadka: "Haan, Netflix ka password jo tumhare paas hai!" 🎬🤣',
  'Doctor: "Aapko roz 10 km chalna chahiye."\nPatient: "Sir 2 hafte se chal raha hun, ab Lahore se Gujranwala pahunch gaya hun, wapas kaise jaun?" 🚶😂',
  'Dost 1: "Bhai tu itna chup kyun baitha hai?"\nDost 2: "Yar charger 1 meter ka hai aur bed 1.5 meter door, zindagi me dard bohat hai!" 🔌🤣',
  'Maid: "Baji aaj chhutti chahiye."\nBaji: "Kyun?"\nMaid: "Aaj mere ghar me mehmaan aa rahe hain, kaam bohat hai."\nBaji: "Aur humara kya?"\nMaid: "Aap bhi kisi ke ghar mehmaan ban kar chali jayen!" 😂',
  'Exam hall me jab kuch na aaye to student aasman ki taraf aise dekhta hai jaise pankhe par saare answers likhe hon! 🌀🤣',
  'Dost: "Yar mera dil toot gaya hai."\nMain: "Chalo chai peete hain, Feviquick se zyada kaam chai karti hai!" ☕😂',
  'Wife: "Tum mujhe bilkul time nahi dete!"\nHusband: "Yar ghadi to gift ki thi pichle saal!" ⌚🤣',
  'Police: "Tumne signal kyun toda?"\nDriver: "Sir main signal nahi, apni qismat tod raha tha, brake fail ho gayi thi!" 🚦😂',
  'Teacher: "Bijli kahan se aati hai?"\nStudent: "Sir mama ke ghar se!"\nTeacher: "Wo kaise?"\nStudent: "Jab bhi light jati hai, abba kehte hain phir band kar di saalon ne!" 💡🤣',
  'Shaadi me sab se zyada active woh uncle hote hain jo na dulhe ko jaante hain na dulhan ko, bas naan aur qorme ki line me sab se aage hote hain! 🍖😂',
  'Dost: "Yar main diet par hun."\nMain: "Kab se?"\nDost: "Abhi samosa khatam kar ke start kar raha hun!" 🥟🤣',
  'Boss: "Aaj office me itna shor kyun hai?"\nHR: "Sir salary aa gayi hai, log khushi se ro rahe hain... aur 2 ghante baad bill dekh kar phir royenge!" 💵😂',
  'Teacher: "Batao sab se tez cheez kya hai?"\nStudent: "Sir, Wi-Fi jab sab so jayen... aur chappal jab ammi ko gussa aaye!" 🩴🤣',
  'Ladka: "Aapka naam kya hai?"\nLadki: "Google pe search kar lo!"\nLadka: "Kya likhun — Free ka attitude?" 😎😂',
  'Patient: "Doctor sahab jab main chai peeta hun to aankh me dard hota hai."\nDoctor: "Cup se chammach nikaal kar piya karo bhai!" 🥄🤣',
  'Dost: "Yar mera phone hang ho raha hai."\nMain: "Storage kitni bachi hai?"\nDost: "12 MB... aur 4000 Good Morning wali photos hain!" 📱😂',
  'Subah uthte hi pehla khayal: "Aaj jaldi so jaunga."\nRaat 2 baje: "Bas ye aakhri video dekh lun!" 🌙🤣',
  'Father: "Beta tum exam me fail kyun hue?"\nSon: "Papa, 100% syllabus me se unhone wahi sawal puche jo maine chhod diye the!" 📖😂',
  'Dost: "Bhai tu itna smart kaise hai?"\nMain: "Bas bachpan me Complan ki jagah ammi ke taane piye hain!" 🤣',
  'Shopkeeper: "Bhai yeh shirt bilkul pakke rang ki hai, utre ga nahi."\nCustomer: "Pichli baar bhi yahi kaha tha, dhone ke baad white baniyan ban gayi thi!" 👕😂',
  'Cricket match ke waqt har ghar me 4 selectors, 3 coaches aur 2 umpires TV ke samne baith kar free coaching de rahe hote hain! 🏏🤣',
  'Dost: "Yar mujhe aisa kaam chahiye jisme mehnat kam ho aur paise zyada."\nMain: "Bhai phir to rishtedaron ki shaadi me lift dene wala photographer ban ja!" 📸😂',
  'Ammi: "Jao bazaar se dhaniya le aao."\nMain: "Kitne ka?"\nAmmi: "Free me maang lena, sabzi wale ko bolna kal 50 rupay ke aaloo liye the!" 🌿🤣',
  'Ladka: "Main tumhare liye chaand taare tod launga!"\nLadki: "Pehle apne kamre ka pankha saaf kar lo, phir NASA join karna!" 🚀😂',
  'Dost: "Bhai mujhe bhoolne ki bimari ho gayi hai."\nMain: "Kab se?"\nDost: "Kya kab se?" 🧠🤣',
  'Barish aate hi desi log do groups me bant jate hain: aik pakode talne wale, aur doosre "Mausam dekho yar!" status lagane wale! 🌧️😂',
  'Waiter: "Sir aap kya lenge?"\nCustomer: "Pehle menu me right side wale rates dekhne do, phir left side se order karunga!" 🍽️🤣',
  'Dost: "Yar meri zindagi me koi twist nahi aa raha."\nMain: "Apne phone ka password ammi ko bata de, 2 minute me thriller movie shuru ho jayegi!" 🎬😂',
  'Teacher: "Agar tumhe 1 crore mil jayen to kya karoge?"\nStudent: "Sir pehle ginnunga, kahin kam to nahi diye!" 💰🤣',
  'Office meeting ka asli matlab: 1 ghanta baith kar yeh decide karna ke aglay hafte aik aur meeting kab rakhni hai! 💼😂',
];

const ENGLISH_JOKES = [
  'Why do programmers prefer dark mode?\nBecause light attracts bugs! 🐛😂',
  'I told my phone I needed space.\nNow it just says "Storage Almost Full." 📱😂',
  'Why did the scarecrow win an award?\nBecause he was outstanding in his field! 🌾😄',
  'My Wi-Fi and I have a lot in common:\nWe both lose connection right when it matters most. 📶😂',
  'Why don’t scientists trust atoms?\nBecause they make up everything! 🧪😄',
  'I asked the gym trainer which machine would impress people most.\nHe pointed at the ATM outside. 💸😂',
  'Why did the math book look so sad?\nBecause it had too many problems! 📘😅',
  'What do you call a fake noodle?\nAn impasta! 🍝😂',
  'Why did the coffee file a police report?\nIt got mugged! ☕🤣',
  'What do you call a sleeping bull?\nA bulldozer! 🐂😂',
  'Why don’t eggs tell jokes?\nThey’d crack each other up! 🥚😄',
  'How does a penguin build its house?\nIgloos it together! 🐧😂',
  'I’m reading a book on anti-gravity.\nI just can’t put it down! 📚😄',
  'Why did the bicycle fall over?\nBecause it was two-tired! 🚲😂',
  'What do you call cheese that isn’t yours?\nNacho cheese! 🧀🤣',
  'My boss told me to have a good day.\nSo I went home! 💼😂',
  'Why can’t you trust stairs?\nThey’re always up to something! 🪜😄',
  'What do you call a belt made of watches?\nA waist of time! ⌚😂',
  'Why did the banana go to the doctor?\nBecause it wasn’t peeling well! 🍌😄',
  'I only know 25 letters of the alphabet.\nI don’t know Y! 🔤😂',
  'Parallel lines have so much in common.\nIt’s a shame they’ll never meet. 📐😅',
  'My phone charger and my patience have one thing in common:\nBoth die at 1%. 🔋😂',
  'Why did the golfer wear two pairs of pants?\nIn case he got a hole in one! ⛳😄',
  'I used to hate facial hair,\nbut then it grew on me! 🧔😂',
  'What do you call a bear with no teeth?\nA gummy bear! 🐻😄',
  'How do you organize a space party?\nYou planet! 🚀😂',
  'Why don’t skeletons fight each other?\nThey don’t have the guts! 💀🤣',
  'Did you hear about the restaurant on the moon?\nGreat food, no atmosphere! 🌙😂',
  'What do you call a snowman with a six-pack?\nAn abdominal snowman! ⛄😄',
  'I told my friend 10 jokes to make him laugh.\nSadly, no pun in ten did! 😂',
];

const DAD_JOKES_URGLISH = [
  'Abba joke: "Beta jab tumhare paas time nahi hota to ghadi kyun pehnte ho?" ⌚😂',
  'Desi Dad Joke: "Aaj mausam kitna suhana hai... chalo beta pankha 3 par kar do, bijli bachao!" 🌀🤣',
  'Papa: "Beta chai thandi ho rahi hai!"\nBeta: "Papa abhi to garam hai."\nPapa: "Haan to garam garam pi lo, thandi kyun hone de rahe ho?" ☕😂',
  'Dad Joke: "Batao kaunsa fruit sab se zyada polite hota hai? — Aam (I am)!" 🥭🤣',
  'Papa: "Beta mobile chhod kar bahar duniya dekho!"\nBeta: "Papa bahar 45 degree garmi hai."\nPapa: "To AC band kar ke fan me baith jao!" 😂',
  'Dad Joke: "Computer ko thand kyun lagti hai? Kyunke uski Windows khuli rehti hain!" 💻🤣',
  'Papa: "Beta jab maine tumhari umar me padhai ki thi to 10 km paidal jata tha!"\nBeta: "Papa tab Google Maps nahi tha na!" 🗺️😂',
  'Dad Joke: "Aik machli paani me kyun rehti hai? Kyunke zameen par uska Wi-Fi nahi chalta!" 🐟🤣',
];

const DAD_JOKES_ENGLISH = [
  'I used to hate facial hair, but then it grew on me. 🧔',
  'I am reading a book about anti-gravity. It is impossible to put down. 📚',
  'Did you hear about the restaurant on the moon? Great food, no atmosphere. 🌙',
  'I only know 25 letters of the alphabet. I do not know Y. 🔤',
  'Why can you not trust stairs? They are always up to something. 🪜',
  'What do you call cheese that is not yours? Nacho cheese. 🧀',
  'I would avoid the sushi if I were you. It is a little fishy. 🍣',
  'Singing in the shower is fun until you get soap in your mouth. Then it is a soap opera. 🧼',
  'What do you call a factory that makes okay products? A satisfactory. 🏭',
  'Why did the invisible man turn down the job offer? He could not see himself doing it. 👻',
];

function getChatKey(chatId, lang, style) {
  return `${String(chatId || 'global')}:${lang}:${style}`;
}

function getSeenSet(key) {
  let set = seenByChat.get(key);
  if (!set) {
    if (seenByChat.size > 400) {
      const oldest = seenByChat.keys().next().value;
      if (oldest) seenByChat.delete(oldest);
    }
    set = new Set();
    seenByChat.set(key, set);
  }
  return set;
}

function pickNonRepeating(bank, chatKey) {
  const seen = getSeenSet(chatKey);
  let unseen = bank.filter((item) => !seen.has(item));
  if (unseen.length === 0) {
    seen.clear();
    unseen = bank.slice();
  }
  const chosen = unseen[Math.floor(Math.random() * unseen.length)];
  seen.add(chosen);
  while (seen.size > MAX_HISTORY_PER_CHAT) {
    const first = seen.values().next().value;
    seen.delete(first);
  }
  return chosen;
}

async function fetchLiveEnglishJoke(timeoutMs = 2800) {
  try {
    const res = await axios.get(JOKE_API_URL, { timeout: timeoutMs });
    const j = res.data || {};
    if (j.type === 'single' && j.joke) {
      return String(j.joke).trim();
    }
    if (j.setup && j.delivery) {
      return `${String(j.setup).trim()}\n\n😂 *${String(j.delivery).trim()}*`;
    }
  } catch {}
  try {
    const res = await axios.get(OFFICIAL_JOKE_API_URL, { timeout: timeoutMs });
    const j = res.data || {};
    if (j.setup && j.punchline) {
      return `${String(j.setup).trim()}\n\n😂 *${String(j.punchline).trim()}*`;
    }
  } catch {}
  return null;
}

/**
 * Returns a localized, non-repeating joke:
 * - Pakistan (+92) / India (+91) connected bots -> Urglish
 * - All other connected bots -> English (live API + curated bank)
 * Users can still explicitly override via `.joke en` or `.joke urdu`.
 */
async function getLocalizedJoke({ sock, extra, args = [], chatId = 'global', style = 'joke', preferLive = false } = {}) {
  const explicitLang = detectExplicitLanguageArg(args);
  const language = explicitLang || resolveBotFunLanguage(sock, extra);
  const chatKey = getChatKey(chatId, language, style);

  if (language === 'urglish') {
    const bank = style === 'dadjoke' ? DAD_JOKES_URGLISH : URGLISH_JOKES;
    const joke = pickNonRepeating(bank, chatKey);
    return { joke, language: 'urglish', source: 'bank' };
  }

  // English mode (all non-PK/IN countries or explicit English override)
  if (preferLive && style !== 'dadjoke') {
    const live = await fetchLiveEnglishJoke(2800);
    const seen = getSeenSet(chatKey);
    if (live && !seen.has(live)) {
      seen.add(live);
      return { joke: live, language: 'english', source: 'api' };
    }
  }

  const bank = style === 'dadjoke' ? DAD_JOKES_ENGLISH : ENGLISH_JOKES;
  const joke = pickNonRepeating(bank, chatKey);
  return { joke, language: 'english', source: 'bank' };
}

function clearJokesState() {
  seenByChat.clear();
}

module.exports = {
  URGLISH_JOKES,
  ENGLISH_JOKES,
  DAD_JOKES_URGLISH,
  DAD_JOKES_ENGLISH,
  getLocalizedJoke,
  clearJokesState,
};

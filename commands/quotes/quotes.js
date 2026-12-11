/**
 * Quotes, facts, wishes and small texts (offline lists)
 */
const { make, pick } = require('../../utils/mini');

const L = {
  joke: ['Why do programmers prefer dark mode? Because light attracts bugs. 🐛', 'I told my phone I needed space. Now it only shows "Storage full". 📱', 'Why did the scarecrow win an award? He was outstanding in his field. 🌾', 'My Wi-Fi and I have a lot in common: we both lose connection when it matters. 📶', 'I asked the gym for a quick workout. They gave me the exit. 🚪', 'Why was the math book sad? It had too many problems. 📘', 'I would tell you a UDP joke, but you might not get it. 😅', 'What do you call a sleeping bull? A bulldozer. 🐂', 'Why did the cricket ball go to school? To improve its spin. 🏏', 'My charger and my patience: both die at 1%. 🔋'],
  dadjoke: ['I used to hate facial hair, but then it grew on me.', 'I am reading a book about anti-gravity. It is impossible to put down.', 'Did you hear about the restaurant on the moon? Great food, no atmosphere.', 'I only know 25 letters of the alphabet. I do not know y.', 'Why can you not trust stairs? They are always up to something.', 'What do you call cheese that is not yours? Nacho cheese.', 'I would avoid the sushi if I were you. It is a little fishy.', 'Singing in the shower is fun until you get soap in your mouth. Then it is a soap opera.'],
  fact: ['Honey never spoils. Edible honey was found in ancient Egyptian tombs. 🍯', 'Octopuses have three hearts and blue blood. 🐙', 'A day on Venus is longer than its year. 🪐', 'Bananas are berries, but strawberries are not. 🍌', 'Sharks existed before trees. 🦈', 'Your stomach gets a new lining every few days. 🧬', 'The Eiffel Tower grows about 15 cm taller in summer. 🗼', 'A bolt of lightning is about five times hotter than the surface of the Sun. ⚡', 'There are more stars in the universe than grains of sand on Earth. ✨', 'Wombat droppings are cube-shaped. 🟫', 'Sound cannot travel through space. 🚀', 'Human bones are about five times stronger than steel of the same weight. 🦴'],
  motivation: ['Small steps every day beat big plans you never start. 🚶', 'You do not have to be perfect, you have to be consistent. 🔁', 'Discipline is choosing what you want most over what you want now. 🎯', 'The best time to start was yesterday. The next best time is now. ⏰', 'Hard days build strong people. 💪', 'Do not watch the clock. Do what it does: keep going. ⌚', 'Your only limit is the one you accept. 🌟', 'Progress, not perfection. 📈', 'Dreams do not work unless you do. 🛠️', 'Fall seven times, stand up eight. 🥋'],
  proverb: ['Actions speak louder than words.', 'A journey of a thousand miles begins with a single step.', 'Every cloud has a silver lining.', 'Patience is bitter, but its fruit is sweet.', 'Do not count your chickens before they hatch.', 'The pen is mightier than the sword.', 'Where there is a will, there is a way.', 'Better late than never.', 'A stitch in time saves nine.', 'Honesty is the best policy.'],
  riddle: ['I have keys but no locks and space but no room. What am I? — *A keyboard* ⌨️', 'What gets wetter the more it dries? — *A towel* 🧻', 'I speak without a mouth and hear without ears. What am I? — *An echo* 🔊', 'The more you take, the more you leave behind. What are they? — *Footsteps* 👣', 'What has hands but cannot clap? — *A clock* 🕰️', 'What can travel around the world while staying in a corner? — *A stamp* ✉️', 'What has a head and a tail but no body? — *A coin* 🪙', 'What comes once in a minute, twice in a moment, never in a thousand years? — *The letter M*'],
  wyr: ['Would you rather be able to fly or be invisible?', 'Would you rather never use social media again or never watch videos again?', 'Would you rather always be 10 minutes late or 20 minutes early?', 'Would you rather have unlimited food or unlimited travel?', 'Would you rather speak every language or play every instrument?', 'Would you rather live in the mountains or by the sea?', 'Would you rather lose your phone or your wallet for a week?', 'Would you rather know the future or change the past?'],
  truth: ['What is the most embarrassing thing you did this year?', 'Who was your first crush?', 'What is a secret talent you have?', 'What is the last lie you told?', 'What is your biggest fear?', 'Which app do you waste the most time on?', 'What is something you pretend to like?', 'Who in this chat would you call at 3 AM?'],
  dare: ['Send a voice note singing the first line of any song.', 'Change your profile picture to a funny face for one hour.', 'Text "I miss you" to the 5th contact on your list. (then say it was a dare)', 'Talk only in emojis for the next 10 minutes.', 'Do 15 push-ups and send proof.', 'Write a poem about the person above you.', 'Say the alphabet backwards in one voice note.', 'Send your most recent photo without explaining it.'],
  pickup: ['Are you Wi-Fi? Because I feel a strong connection. 📶', 'Do you have a map? I keep getting lost in your eyes. 🗺️', 'Are you a magician? Whenever I look at you, everyone else disappears. 🎩', 'Is your name Google? Because you have everything I am searching for. 🔎', 'Are you a loan? Because you have my interest. 💸', 'Do you believe in love at first sight, or should I walk by again? 🚶'],
  compliment: ['You have a great sense of humour. 😄', 'You make hard things look easy. 🌟', 'Your kindness is contagious. 💛', 'You are more helpful than you realise. 🤝', 'You light up every chat you join. ✨', 'Your ideas are really creative. 💡', 'You are someone people can rely on. 🛡️', 'You have a wonderful smile. 😊'],
  advice: ['Sleep on big decisions.', 'Drink more water than you think you need.', 'Back up your files today.', 'Say thank you more often.', 'Learn one new thing every week.', 'Do not compare your chapter 1 to someone else’s chapter 20.', 'Turn off notifications for a day. See what happens.', 'Write down your goals. Check them monthly.'],
  fortune: ['🔮 A pleasant surprise is waiting for you this week.', '🔮 Someone is thinking about you right now.', '🔮 A small risk will pay off soon.', '🔮 Your patience will be rewarded.', '🔮 Good news arrives from far away.', '🔮 Today is a good day to start something new.', '🔮 An old friend will get in touch.', '🔮 Trust your first instinct today.'],
  affirm: ['I am capable of handling whatever today brings.', 'I grow a little every day.', 'I deserve rest and I deserve success.', 'My effort matters and my future is bright.', 'I choose calm over worry today.', 'I am enough, just as I am.'],
  lifehack: ['Put a rubber band around a paint can rim to wipe the brush on.', 'Freeze leftover coffee in ice trays for iced coffee without dilution.', 'Take a photo of where you parked.', 'Use the 2-minute rule: if it takes under 2 minutes, do it now.', 'Charge your phone with airplane mode on to speed it up.', 'Use a bookmark folder called "Read later" and clean it every Sunday.'],
  twister: ['She sells seashells by the seashore.', 'Peter Piper picked a peck of pickled peppers.', 'How much wood would a woodchuck chuck if a woodchuck could chuck wood?', 'Red lorry, yellow lorry, red lorry, yellow lorry.', 'Fresh French fried fly fritters.', 'Betty Botter bought some butter, but she said the butter is bitter.'],
  shayari: ['Dil ki baat labon tak na aaye, to khamoshi bhi ek zabaan hoti hai. 🌙', 'Waqt ka kya hai guzar jata hai, yaadon mein bas chehra thehar jata hai. ⏳', 'Mehnat ki raah par chalte raho, manzil khud pata dhoondh legi. 🚶', 'Ek muskurahat se badal jaati hain duniya ki baatein, bas dil saaf hona chahiye. 😊', 'Raat ke baad subah zaroor aati hai, bas intezaar ka hunar seekh lo. 🌅', 'Dosti woh rishta hai jo bina naam ke bhi sab se gehra hota hai. 🤝'],
  goodmorning: ['🌅 Good morning! May your day be full of small wins and good news.', '☀️ Rise and shine! Today is a fresh page. Write something nice on it.', '🌸 Good morning! Smile first, then conquer the day.', '☕ Good morning! Coffee ready? The world is waiting for you.', '🌞 Subah bakhair! Allah aap ka din aasaan aur barkat wala banaye.'],
  goodnight: ['🌙 Good night! Let go of today and sleep well.', '⭐ Sweet dreams! Tomorrow is another chance.', '😴 Good night! Rest well, you earned it.', '🌌 Shab bakhair! Allah aap ko sukoon wali neend de.', '💤 Close your eyes, breathe slowly, and let the day end.'],
  birthday: ['🎂 Happy Birthday! May this year bring you health, happiness and everything you wish for. 🎉', '🎈 Wishing you a day as special as you are. Happy Birthday!', '🥳 Another year older, another year better. Happy Birthday!', '🎁 Janamdin mubarak! Allah aap ko hamesha khush rakhe.', '🍰 Happy Birthday! Eat cake, make wishes, and enjoy every moment.'],
  eid: ['🌙 Eid Mubarak! May Allah accept your prayers and fill your home with joy.', '🕌 Taqabbal Allahu minna wa minkum. Eid Mubarak!', '✨ Eid Mubarak! Wishing you peace, happiness and delicious food.', '🌟 Aap ko aur aap ke ghar walon ko Eid Mubarak!'],
  sorry: ['I am really sorry. I was wrong and I will do better. 🙏', 'Please forgive me. Our friendship matters more to me than my pride.', 'Sorry for the trouble. I did not mean to hurt you.', 'I apologise. Let me make it right.'],
  thanks: ['Thank you so much! I really appreciate it. 🙏', 'Thanks a lot, you made my day easier. 💛', 'Grateful for your help. Thank you!', 'Shukriya! Aap ki madad ka bohat shukriya. 🤝'],
};

const one = (key, title) => () => `${title}\n\n${pick(L[key])}`;

module.exports = make('quotes', [
  {
    n: 'jokex',
    a: ['funnyjoke'],
    d: 'A random joke',
    ex: '',
    run: async ({ args, extra, msg, sock }) => {
      const { getLocalizedJoke } = require('../../utils/jokesEngine');
      const chatId = extra?.from || msg?.key?.remoteJid;
      const { joke } = await getLocalizedJoke({ sock, extra, args, chatId, style: 'joke', preferLive: true });
      return `😂 *Joke*\n\n${joke}`;
    },
  },
  {
    n: 'dadjoke',
    d: 'A dad joke',
    ex: '',
    run: async ({ args, extra, msg, sock }) => {
      const { getLocalizedJoke } = require('../../utils/jokesEngine');
      const chatId = extra?.from || msg?.key?.remoteJid;
      const { joke } = await getLocalizedJoke({ sock, extra, args, chatId, style: 'dadjoke', preferLive: false });
      return `👨 *Dad Joke*\n\n${joke}`;
    },
  },
  { n: 'randfact',  d: 'A random fun fact', ex: '', run: one('fact', '🧠 *Did you know?*') },
  { n: 'motivateme',  d: 'A motivation quote', ex: '', run: one('motivation', '💪 *Motivation*') },
  { n: 'proverb', d: 'A proverb', ex: '', run: one('proverb', '📜 *Proverb*') },
  { n: 'riddlex', a: ['puzzle'], d: 'A riddle with the answer', ex: '', run: one('riddle', '🧩 *Riddle*') },
  { n: 'wyrq',  d: 'Would you rather…', ex: '', run: one('wyr', '🤔 *Would you rather*') },
  {
    n: 'truthq',
    a: ['truthquestion'],
    d: 'A fresh AI truth question',
    ex: '',
    run: async ({ args, extra, msg, sock }) => {
      const tod = require('../../utils/truthOrDareEngine');
      const chatId = extra?.from || msg?.key?.remoteJid;
      const { mode, customTopic } = tod.parseTruthOrDareArgs(args, 'classic');
      const language = tod.resolveTruthOrDareLanguage(args, sock, extra, mode);
      const targetPlayer = tod.extractTargetPlayer(msg, extra);
      const result = await tod.getTruthOrDare({ type: 'truth', mode, language, customTopic, chatId });
      return tod.formatTruthOrDareMessage({
        type: 'truth',
        mode: result.mode,
        question: result.question,
        source: result.source,
        prefix: extra?.prefix || '.',
        targetPlayer,
        customTopic,
      });
    },
  },
  {
    n: 'dareq',
    a: ['darechallenge'],
    d: 'A fresh AI dare challenge',
    ex: '',
    run: async ({ args, extra, msg, sock }) => {
      const tod = require('../../utils/truthOrDareEngine');
      const chatId = extra?.from || msg?.key?.remoteJid;
      const { mode, customTopic } = tod.parseTruthOrDareArgs(args, 'classic');
      const language = tod.resolveTruthOrDareLanguage(args, sock, extra, mode);
      const targetPlayer = tod.extractTargetPlayer(msg, extra);
      const result = await tod.getTruthOrDare({ type: 'dare', mode, language, customTopic, chatId });
      return tod.formatTruthOrDareMessage({
        type: 'dare',
        mode: result.mode,
        question: result.question,
        source: result.source,
        prefix: extra?.prefix || '.',
        targetPlayer,
        customTopic,
      });
    },
  },
  { n: 'pickupx',  d: 'A pickup line', ex: '', run: one('pickup', '💘 *Pickup line*') },
  { n: 'complimentx',  d: 'A compliment', ex: '', run: one('compliment', '🌷 *Compliment*') },
  { n: 'adviceme', a: ['tip4life'], d: 'A little advice', ex: '', run: one('advice', '🧭 *Advice*') },
  { n: 'fortunecookie',  d: 'A fortune cookie', ex: '', run: () => pick(L.fortune) },
  { n: 'affirmme', d: 'A positive affirmation', ex: '', run: one('affirm', '🌼 *Affirmation*') },
  { n: 'lifehackx',  d: 'A life hack', ex: '', run: one('lifehack', '💡 *Life hack*') },
  { n: 'tonguetwister', d: 'A tongue twister', ex: '', run: one('twister', '👅 *Tongue twister*') },
  { n: 'shayarix', a: ['urdushayari'], d: 'A short Roman Urdu line', ex: '', run: one('shayari', '🌙 *Shayari*') },
  { n: 'wishmorning',  d: 'A good morning message', ex: '', run: () => pick(L.goodmorning) },
  { n: 'wishnight', a: ['gn'], d: 'A good night message', ex: '', run: () => pick(L.goodnight) },
  { n: 'wishbirthday', a: ['bdaywish'], d: 'Birthday wish (add a name)', u: '[name]', ex: 'Ali', run: ({ text }) => `${pick(L.birthday)}${text ? `\n\n— for *${text}*` : ''}` },
  { n: 'wisheid', a: ['eidwish'], d: 'Eid wish', ex: '', run: () => pick(L.eid) },
  { n: 'sorrymsg', d: 'An apology message', ex: '', run: () => pick(L.sorry) },
  { n: 'thanksmsg', d: 'A thank-you message', ex: '', run: () => pick(L.thanks) },
  { n: 'quickquiz', a: ['trivia2'], d: 'A quick general knowledge question (answer shown below)', ex: '', run: () => { const Q = [['What is the capital of Australia?', 'Canberra'], ['How many continents are there?', '7'], ['Which planet is known as the Red Planet?', 'Mars'], ['What is H2O?', 'Water'], ['Who wrote "Romeo and Juliet"?', 'William Shakespeare'], ['How many days are in a leap year?', '366'], ['What is the largest ocean?', 'The Pacific Ocean'], ['Which gas do plants absorb?', 'Carbon dioxide'], ['What is the smallest prime number?', '2'], ['Which country has the city of Istanbul?', 'Turkey']]; const [q, a] = pick(Q); return `❓ *${q}*\n\nAnswer: .quizans ${Q.findIndex((x) => x[0] === q)}`; } },
  { n: 'quizans', d: 'Show the answer of a quiz (number from .quiz)', u: '<number>', ex: '0', run: ({ args }) => { const A = ['Canberra', '7', 'Mars', 'Water', 'William Shakespeare', '366', 'The Pacific Ocean', 'Carbon dioxide', '2', 'Turkey']; const i = parseInt(args[0], 10); return A[i] ? `✅ Answer: *${A[i]}*` : 'Use the number shown under the question.'; } },
]);

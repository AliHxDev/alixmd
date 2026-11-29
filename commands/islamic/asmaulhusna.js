const names = [
    {num:1,arabic:"اللَّهُ",name:"Allah",meaning:"The Greatest Name"},
    {num:2,arabic:"الرَّحْمَنُ",name:"Ar-" + require('../../config').botName + "",meaning:"The All-Compassionate"},
    {num:3,arabic:"الرَّحِيمُ",name:"Ar-Raheem",meaning:"The All-Merciful"},
    {num:4,arabic:"الْمَلِكُ",name:"Al-Malik",meaning:"The Absolute Ruler"},
    {num:5,arabic:"الْقُدُّوسُ",name:"Al-Quddus",meaning:"The Pure One"},
    {num:6,arabic:"السَّلَامُ",name:"As-Salam",meaning:"The Source of Peace"},
    {num:7,arabic:"الْمُؤْمِنُ",name:"Al-Mu'min",meaning:"The Inspirer of Faith"},
    {num:8,arabic:"الْمُهَيْمِنُ",name:"Al-Muhaymin",meaning:"The Guardian"},
    {num:9,arabic:"الْعَزِيزُ",name:"Al-Aziz",meaning:"The Victorious"},
    {num:10,arabic:"الْجَبَّارُ",name:"Al-Jabbar",meaning:"The Compeller"},
    {num:11,arabic:"الْمُتَكَبِّرُ",name:"Al-Mutakabbir",meaning:"The Greatest"},
    {num:12,arabic:"الْخَالِقُ",name:"Al-Khaliq",meaning:"The Creator"},
    {num:13,arabic:"الْبَارِئُ",name:"Al-Bari",meaning:"The Maker of Order"},
    {num:14,arabic:"الْمُصَوِّرُ",name:"Al-Musawwir",meaning:"The Shaper of Beauty"},
    {num:15,arabic:"الْغَفَّارُ",name:"Al-Ghaffar",meaning:"The Forgiving"},
    {num:16,arabic:"الْقَهَّارُ",name:"Al-Qahhar",meaning:"The Subduer"},
    {num:17,arabic:"الْوَهَّابُ",name:"Al-Wahhab",meaning:"The Giver of All"},
    {num:18,arabic:"الرَّزَّاقُ",name:"Ar-Razzaq",meaning:"The Sustainer"},
    {num:19,arabic:"الْفَتَّاحُ",name:"Al-Fattah",meaning:"The Opener"},
    {num:20,arabic:"الْعَلِيمُ",name:"Al-Alim",meaning:"The Knower of All"},
];

async function asmaulhusnaCommand(sock, from, msg, args) {
    try {
        const num = parseInt(args[0]);

        if (num && num >= 1 && num <= 20) {
            const n = names[num - 1];

            await sock.sendMessage(from, {
                text: `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴀsᴍᴀᴜʟ ʜᴜsɴᴀ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ 🔢 ɴᴜᴍʙᴇʀ:* ${n.num}
*┋⋄ ➠ ☪️ ᴀʀᴀʙɪᴄ:* ${n.arabic}
*┋⋄ ➠ 📖 ɴᴀᴍᴇ:* ${n.name}
*┋⋄ ➠ 💡 ᴍᴇᴀɴɪɴɢ:* ${n.meaning}
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
            }, {
                quoted: msg
            });

        } else {

            let text = `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴀsᴍᴀᴜʟ ʜᴜsɴᴀ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
`;

            names.forEach(n => {
                text += `*┋⋄ ➠ ${n.num}. ${n.arabic} - ${n.name}*\n`;
            });

            text += `*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ 📝 ᴜsᴇ:*
*┋⋄ ➠ .ᴀsᴍᴀᴜʟʜᴜsɴᴀ <1-20>*
*┋⋄ ➠ 📌 ᴇxᴀᴍᴘʟᴇ:*
*┋⋄ ➠ .ᴀsᴍᴀᴜʟʜᴜsɴᴀ 1*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`;

            await sock.sendMessage(from, {
                text
            }, {
                quoted: msg
            });
        }
    } catch (err) {
        console.error('[asmaulhusna] Error:', err);
        await sock.sendMessage(from, { text: `❌ Error: ${err.message}` }, { quoted: msg }).catch(() => {});
    }
}


module.exports = require('../../utils/adapter').legacy(asmaulhusnaCommand, {"name":"asmaulhusna","aliases":[],"category":"islamic","access":"public","sig":"args"});

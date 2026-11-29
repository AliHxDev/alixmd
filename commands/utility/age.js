async function ageCommand(sock, from, msg, args) {
    const dob = args[0];

    if (!dob) {
        return await sock.sendMessage(from, {
            text: `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴀɢᴇ ᴄᴀʟᴄᴜʟᴀᴛᴏʀ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ᴜsᴀɢᴇ:*
*┋⋄ ➠ .ᴀɢᴇ ᴅᴅ/ᴍᴍ/ʏʏʏʏ*
*┋⋄ ➠ 📅 ᴇxᴀᴍᴘʟᴇ:*
*┋⋄ ➠ .ᴀɢᴇ 15/08/2005*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, {
            quoted: msg
        });
    }

    try {
        const parts = dob.split('/');
        if (parts.length !== 3) throw new Error('Invalid format');

        const [d, m, y] = parts.map(Number);

        if (
            !Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y) ||
            d < 1 || d > 31 || m < 1 || m > 12 || y < 1900 || y > new Date().getFullYear()
        ) {
            throw new Error('Invalid date values');
        }

        const birth = new Date(y, m - 1, d);

        // Catches cases like 31/02/2020 which JS "rolls over" into a valid-looking
        // but wrong date instead of erroring.
        if (birth.getDate() !== d || birth.getMonth() !== m - 1 || birth.getFullYear() !== y) {
            throw new Error('Invalid calendar date');
        }

        const now = new Date();

        if (birth > now) throw new Error('Date of birth is in the future');

        let age = now.getFullYear() - birth.getFullYear();
        const monthDiff = now.getMonth() - birth.getMonth();

        if (
            monthDiff < 0 ||
            (monthDiff === 0 && now.getDate() < birth.getDate())
        ) {
            age--;
        }

        await sock.sendMessage(from, {
            text: `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴀɢᴇ ᴄᴀʟᴄᴜʟᴀᴛᴏʀ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ 🎂 ᴅᴀᴛᴇ ᴏғ ʙɪʀᴛʜ:*
*┋⋄ ➠ ${dob}*
*┋*
*┋⋄ ➠ 👤 ʏᴏᴜʀ ᴀɢᴇ:*
*┋⋄ ➠ ${age} ʏᴇᴀʀs ᴏʟᴅ*
*┋*
*┋⋄ ➠ 🎉 ʜᴀᴠᴇ ᴀ*
*┋⋄ ➠ ɢʀᴇᴀᴛ ᴅᴀʏ!*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, {
            quoted: msg
        });

    } catch (e) {
        await sock.sendMessage(from, {
            text: `*╭┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉┉━┈⍟*
*┋*  *_${require('../../config').botName} ᴀɢᴇ ᴄᴀʟᴄᴜʟᴀᴛᴏʀ_*
*┋┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉┉━•⟢*
*┋⋄ ➠ ❌ ɪɴᴠᴀʟɪᴅ*
*┋⋄ ➠ ᴅᴀᴛᴇ ꜰᴏʀᴍᴀᴛ.*
*┋⋄ ➠ ᴜsᴇ: ᴅᴅ/ᴍᴍ/ʏʏʏʏ*
*╰┉┉┉┉◉◉◉┉┉┉┉┉┉┉┉┉━┈┈⍟*`
        }, {
            quoted: msg
        });
    }
}


module.exports = require('../../utils/adapter').legacy(ageCommand, {"name":"age","aliases":[],"category":"utility","access":"public","sig":"args"});

let activeHeavy = 0;

async function runHeavy(fn) {
  if (activeHeavy >= 3) {
    throw new Error('Server is busy processing media. Please try again in a few seconds.');
  }
  activeHeavy++;
  try {
    return await fn();
  } finally {
    activeHeavy = Math.max(0, activeHeavy - 1);
  }
}

module.exports = { runHeavy };

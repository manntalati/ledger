// Built-in merchant / keyword dictionary for the heuristic classifier.
// Keys match `Category.builtinKey` on the default categories. Patterns are matched
// as whole words (or word prefixes for entries ending in '*') against the
// normalized description. Add freely: this is the cheapest accuracy win.

export const BUILTIN_PATTERNS: Record<string, string[]> = {
  housing: [
    'rent', 'landlord', 'apartment*', 'apts', 'property management', 'leasing', 'mortgage', 'hoa',
    'renters insurance', 'lemonade', 'storage', 'public storage', 'ikea', 'home depot', 'lowes',
  ],
  groceries: [
    'grocery*', 'groceries', 'supermarket', 'kroger', 'safeway', 'whole foods', 'wholefds', 'trader joe*',
    'aldi', 'meijer', 'jewel osco', 'jewel', 'schnucks', 'county market', 'hy vee', 'hyvee', 'publix',
    'wegmans', 'heb', 'h e b', 'food lion', 'giant eagle', 'sprouts', 'costco', 'sams club', 'instacart',
    'walmart grocery', 'amazon fresh', 'fresh thyme', 'patel brothers', 'h mart', 'hmart', 'fareway',
    'stop shop', 'market basket', 'piggly wiggly', 'winco', 'vons', 'ralphs', 'albertsons',
  ],
  dining: [
    'restaurant*', 'cafe', 'coffee', 'starbucks', 'dunkin', 'peets', 'mcdonald*', 'mcdonalds', 'burger*',
    'chipotle', 'panera', 'subway', 'taco bell', 'wendys', 'chick fil a', 'chickfila', 'popeyes', 'kfc',
    'five guys', 'shake shack', 'in n out', 'jimmy john*', 'jersey mikes', 'potbelly', 'qdoba', 'noodles',
    'panda express', 'sweetgreen', 'cava', 'raising canes', 'canes', 'wingstop', 'buffalo wild', 'dominos',
    'pizza*', 'papa john*', 'little caesars', 'sonic', 'arbys', 'dairy queen', 'culvers', 'portillos',
    'doordash', 'dd doordash', 'ubereats', 'uber eats', 'grubhub', 'postmates', 'seamless', 'caviar',
    'sushi', 'ramen', 'thai', 'pho', 'taqueria', 'grill', 'diner', 'bistro', 'kitchen', 'bakery', 'boba',
    'tea', 'kung fu tea', 'bar', 'pub', 'tavern', 'brewery', 'brewing', 'smoothie', 'jamba', 'insomnia cookies',
    'crumbl', 'krispy kreme', 'tim hortons', 'dutch bros', 'blue bottle', 'ihop', 'dennys', 'waffle house',
    'olive garden', 'applebees', 'chilis', 'red robin', 'texas roadhouse', 'cheesecake factory', 'bww',
    'mod pizza', 'blaze pizza', 'halal', 'chopt', 'firehouse subs', 'wawa', 'sheetz', 'food',
  ],
  transport: [
    'uber', 'lyft', 'taxi', 'cab', 'transit', 'mta', 'cta', 'mtd', 'bart', 'metra', 'amtrak', 'greyhound',
    'megabus', 'parking', 'parkmobile', 'spothero', 'toll*', 'ezpass', 'e zpass', 'ipass', 'shell',
    'chevron', 'exxon', 'exxonmobil', 'mobil', 'bp', 'marathon', 'speedway', 'circle k', 'citgo', 'sunoco',
    'valero', 'phillips 66', 'casey*', 'caseys', 'quiktrip', 'qt', 'racetrac', 'gas', 'fuel', 'gasoline',
    'jiffy lube', 'autozone', 'oreilly', 'advance auto', 'car wash', 'dmv', 'geico', 'progressive',
    'state farm', 'allstate', 'lime', 'bird', 'divvy', 'citi bike', 'zipcar', 'turo', 'tesla supercharger',
  ],
  shopping: [
    'amazon', 'amzn', 'amazon mktp', 'target', 'walmart', 'wal mart', 'best buy', 'apple store', 'ebay',
    'etsy', 'shein', 'temu', 'zara', 'h m', 'uniqlo', 'nike', 'adidas', 'lululemon', 'gap', 'old navy',
    'nordstrom', 'macys', 'kohls', 'tj maxx', 'tjmaxx', 'marshalls', 'ross', 'urban outfitters', 'abercrombie',
    'american eagle', 'foot locker', 'sephora', 'ulta', 'bed bath', 'wayfair', 'dollar tree', 'dollar general',
    'five below', 'michaels', 'hobby lobby', 'staples', 'office depot', 'gamestop', 'newegg', 'b h photo',
    'micro center', 'shop', 'store', 'outlet', 'mall', 'walgreens', 'cvs',
  ],
  entertainment: [
    'movie*', 'cinema*', 'amc', 'regal', 'cinemark', 'theater', 'theatre', 'ticketmaster', 'stubhub',
    'seatgeek', 'eventbrite', 'concert', 'steam', 'steampowered', 'playstation', 'xbox', 'nintendo',
    'epic games', 'riot', 'twitch', 'bowling', 'golf', 'topgolf', 'museum', 'zoo', 'arcade', 'dave buster*',
    'club', 'nightclub', 'festival', 'sports', 'game',
  ],
  subscriptions: [
    'netflix', 'spotify', 'hulu', 'disney plus', 'disneyplus', 'hbo', 'max', 'paramount', 'peacock',
    'youtube premium', 'youtube', 'apple com bill', 'apple com', 'itunes', 'icloud', 'google storage',
    'google one', 'chatgpt', 'openai', 'anthropic', 'claude', 'notion', 'github', 'adobe', 'microsoft',
    'office 365', 'dropbox', 'audible', 'kindle', 'prime video', 'amazon prime', 'prime membership',
    'patreon', 'substack', 'nyt', 'new york times', 'wsj', 'duolingo', 'canva', 'grammarly', 'linkedin',
    'crunchyroll', 'siriusxm', 'subscription', 'membership',
  ],
  utilities: [
    'electric*', 'ameren', 'comed', 'duke energy', 'pge', 'pg e', 'con ed', 'coned', 'water', 'sewer',
    'gas company', 'nicor', 'internet', 'comcast', 'xfinity', 'spectrum', 'att', 'at t', 'verizon',
    't mobile', 'tmobile', 'mint mobile', 'visible', 'cricket', 'google fi', 'boost mobile', 'cox',
    'frontier', 'utility', 'utilities', 'trash', 'waste management',
  ],
  health: [
    'pharmacy', 'cvs pharmacy', 'walgreens pharmacy', 'rx', 'doctor', 'dr', 'clinic', 'hospital', 'medical',
    'dental', 'dentist', 'orthodont*', 'optometr*', 'vision', 'eye', 'urgent care', 'mckinley', 'labcorp',
    'quest diagnostics', 'therapy', 'therapist', 'counseling', 'gym', 'fitness', 'planet fitness', 'la fitness',
    'equinox', 'crunch', 'anytime fitness', 'orangetheory', 'peloton', 'yoga', 'crossfit', 'arc', 'insurance copay',
    'copay', 'gnc', 'vitamin*',
  ],
  travel: [
    'airline*', 'airlines', 'airways', 'delta', 'united', 'american air*', 'southwest', 'jetblue', 'spirit',
    'frontier airlines', 'alaska air', 'hotel', 'hotels', 'marriott', 'hilton', 'hyatt', 'ihg', 'holiday inn',
    'airbnb', 'vrbo', 'expedia', 'booking com', 'kayak', 'priceline', 'hostel', 'resort', 'hertz', 'enterprise',
    'avis', 'budget rent', 'national car', 'tsa', 'clear', 'airport', 'travel',
  ],
  education: [
    'tuition', 'university', 'college', 'uiuc', 'illinois', 'school', 'textbook*', 'bookstore', 'chegg',
    'pearson', 'mcgraw', 'cengage', 'coursera', 'udemy', 'leetcode', 'quizlet', 'course', 'exam', 'gre',
    'gmat', 'lsat', 'mcat', 'student', 'library',
  ],
  personal: [
    'salon', 'barber*', 'haircut', 'great clips', 'supercuts', 'spa', 'nails', 'nail salon', 'massage',
    'laundry', 'laundromat', 'dry clean*', 'cosmetic*', 'skincare',
  ],
  gifts: [
    'gift*', 'donation', 'donate', 'charity', 'gofundme', 'red cross', 'church', 'mosque', 'temple', 'tithe',
    'flowers', '1 800 flowers', 'venmo gift', 'birthday', 'wedding', 'registry', 'fundraiser',
  ],
  fees: [
    'fee', 'fees', 'interest charge', 'interest charged', 'finance charge', 'late fee', 'late payment',
    'overdraft', 'nsf', 'atm fee', 'annual fee', 'foreign transaction', 'service charge', 'penalty',
  ],
  // Income
  salary: [
    'payroll', 'paycheck', 'salary', 'direct dep*', 'dir dep', 'wages', 'adp', 'gusto', 'paychex',
    'workday', 'employer', 'stipend', 'ta pay', 'ra pay', 'internship',
  ],
  side: ['freelance', 'upwork', 'fiverr', 'side gig', 'contract', 'commission', 'tutoring', 'doordash pay', 'uber pay', 'etsy payout', 'ebay payout'],
  support: ['mom', 'dad', 'parents', 'family', 'allowance', 'scholarship', 'grant', 'financial aid', 'fafsa'],
  refunds: ['refund', 'return', 'reversal', 'credit adjustment', 'cashback', 'cash back', 'reimbursement', 'reimburse'],
  interest: ['interest paid', 'interest', 'dividend*', 'apy', 'bonus'],
};

// Patterns that are too generic to trust on their own get a lower weight.
export const WEAK_PATTERNS = new Set([
  'food', 'shop', 'store', 'outlet', 'mall', 'bar', 'tea', 'kitchen', 'grill', 'game', 'sports', 'club',
  'gas', 'water', 'eye', 'dr', 'arc', 'max', 'clear', 'cab', 'qt', 'bp', 'lime', 'bird', 'student', 'course',
  'exam', 'library', 'school', 'membership', 'subscription', 'travel', 'interest', 'bonus', 'return',
  'contract', 'mom', 'dad', 'family', 'youtube', 'microsoft', 'linkedin', 'illinois', 'united', 'delta',
  'spirit', 'enterprise', 'budget rent', 'national car', 'visible', 'cox', 'frontier', 'storage',
]);

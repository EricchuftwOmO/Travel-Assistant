// Mock mode: the assistant without a language model (AI_MOCK=true, or no GROQ_API_KEY).
//
// The mock stands in for the model inside the same tool-calling chain (agent.js), so it behaves like the real
// assistant: a flight question with two airports really calls search_flights and the answer is written from what
// the flight service returned (the app shows the same flight cards). Any other question gets a realistic canned
// answer for its subject (packing, food, getting around, ...), with the trip's destination and dates when the chat
// sends them. Answers are saved with source "stub", so the app can say they are sample answers.
//
// The canned answers give general advice only: no prices, opening hours or entry rules are made up.

const isMockMode = () => process.env.AI_MOCK === 'true' || !process.env.GROQ_API_KEY;

// Common cities -> main airport, so "flights from Seattle to Tokyo" works without codes.
const CITY_AIRPORTS = {
    seattle: 'SEA', portland: 'PDX', 'san francisco': 'SFO', 'los angeles': 'LAX', vancouver: 'YVR',
    'new york': 'JFK', chicago: 'ORD', boston: 'BOS', honolulu: 'HNL', tokyo: 'HND', osaka: 'KIX',
    taipei: 'TPE', seoul: 'ICN', 'hong kong': 'HKG', singapore: 'SIN', bangkok: 'BKK', shanghai: 'PVG',
    beijing: 'PEK', london: 'LHR', paris: 'CDG', amsterdam: 'AMS', frankfurt: 'FRA', sydney: 'SYD',
};

// The chat adds "(Trip: <title>, <destination>, <start> to <end>)" after the question.
function readPrompt(prompt) {
    const text = String(prompt || '').replace(/^Topic: \w+\nQuestion: /, '');
    // The title ends at the first comma, so a destination like "Kyoto, Japan" stays whole.
    const match = text.match(/\n\n\(Trip: (.*?), (.+), (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})\)\s*$/);
    const question = match ? text.slice(0, match.index) : text;
    const topic = (String(prompt || '').match(/^Topic: (\w+)/) || [])[1] || 'general';
    return {
        question: question.trim(),
        topic,
        trip: match ? { title: match[1], destination: match[2].trim(), start: match[3], end: match[4] } : null,
    };
}

// The two airports a flight question names, in order (codes like SEA, or city names).
function findAirports(question) {
    const found = [];
    // City names first, so "New York" is not read as the code NEW. Codes must be written in capitals.
    const re = new RegExp(`\\b(${Object.keys(CITY_AIRPORTS).join('|')})\\b|\\b([A-Za-z]{3})\\b`, 'gi');
    for (const m of question.matchAll(re)) {
        const code = m[1] ? CITY_AIRPORTS[m[1].toLowerCase()] : m[2] === m[2].toUpperCase() ? m[2] : null;
        if (code && !found.includes(code)) found.push(code);
    }
    return found.slice(0, 2);
}

const SUBJECTS = [
    ['flights', /\b(flights?|fly|flying|airfare|plane tickets?|airlines?)\b/i],
    ['packing', /\b(pack|packing|bring|luggage|suitcase|wear|clothes|clothing)\b/i],
    ['food', /\b(food|eat|eating|restaurants?|dish(es)?|cuisine|must-try|dinner|lunch|breakfast)\b/i],
    ['transport', /\b(get around|getting around|transport|transit|trains?|subway|metro|bus(es)?|taxis?|rental car|drive)\b/i],
    ['budget', /\b(budget|cheap|cost|costs|money|expensive|save|saving|afford)\b/i],
    ['safety', /\b(safe|safety|scams?|insurance|emergency|emergencies)\b/i],
    ['entry', /\b(visa|visas|passport|entry requirements?)\b/i],
    ['itinerary', /\b(itinerary|plan|planning|things to do|what to see|sights|days? in)\b/i],
];
const TOPIC_SUBJECT = { packing: 'packing', food: 'food', safety: 'safety', budget: 'budget', itinerary: 'itinerary' };

function subjectOf(question, topic) {
    const hit = SUBJECTS.find(([, re]) => re.test(question));
    return hit ? hit[0] : TOPIC_SUBJECT[topic] || 'general';
}

const monthName = (date) => new Date(`${date}T00:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
const tripDays = (trip) => Math.round((Date.parse(trip.end) - Date.parse(trip.start)) / 86400000) + 1;

const CANNED = {
    packing: (place, trip) => [
        `Here's a packing list${place ? ` for ${place}` : ''}${trip ? ` in ${monthName(trip.start)}` : ''}:`,
        '',
        `- **Clothes:** layers you can mix and match${trip ? ` for ${tripDays(trip)} days` : ''}, plus one smarter outfit. Check the forecast a few days before you leave.`,
        '- **Shoes:** comfortable walking shoes you have already broken in; most city days mean a lot of walking.',
        '- **Documents:** passport, booking confirmations and travel insurance details, with copies saved on your phone.',
        '- **Tech:** phone charger, a power bank and the right plug adapter.',
        '- **Carry-on:** medicines, a change of clothes and anything valuable, in case checked luggage is delayed.',
        '',
        'Leave some room in your suitcase for things you buy on the trip.',
    ],
    food: (place) => [
        `Some ways to eat well${place ? ` in ${place}` : ''}:`,
        '',
        '- **Try the local specialities first.** Ask your hotel staff where they eat; their tips usually beat top-10 lists.',
        '- **Go where it is busy with locals,** especially at lunch, when many places have good-value set menus.',
        '- **Visit a market or food hall** to taste several small dishes in one go.',
        '- **Book ahead** for any restaurant you really want to try, and check opening days before you go.',
        '- **Dietary needs:** learn the words for your allergies or diet, or carry a short translated card.',
    ],
    transport: (place) => [
        `Getting around${place ? ` ${place}` : ''}:`,
        '',
        '- **Public transport** is usually the fastest and cheapest way around a big city. Look for a rechargeable transit card or a day pass.',
        '- **Download the local transit or maps app** before you arrive, and save offline maps in case you lose signal.',
        '- **Taxis and ride-hailing** are handy late at night or with luggage; check which apps work there.',
        '- **Walk** between nearby sights; you will see more and it is often quicker for short hops.',
        '- **Airport transfer:** check the train or bus from the airport before you land, so you are not deciding while tired.',
    ],
    budget: (place, trip) => [
        `Ways to keep${place ? ` a ${place}` : ' the'} trip within budget:`,
        '',
        `- **Set a daily amount**${trip ? ` for your ${tripDays(trip)} days` : ''} for food, transport and activities, and record what you spend. The trip's **Expenses** tab can split shared costs.`,
        '- **Book flights and hotels early,** and compare dates: moving a day often changes the price.',
        '- **Eat your main meal at lunch,** when set menus tend to be cheaper than dinner.',
        '- **Use public transport passes** instead of taxis.',
        '- **Look for free sights,** like parks, markets, free museum days and walking tours.',
    ],
    safety: (place) => [
        `Staying safe${place ? ` in ${place}` : ''}:`,
        '',
        '- **Travel insurance** that covers medical care, cancellations and lost luggage is worth having.',
        '- **Keep valuables close** in crowded places like stations and markets, and keep a backup card apart from your wallet.',
        '- **Save the local emergency number** and your hotel address on your phone.',
        '- **Watch for common scams,** such as unofficial taxis or strangers offering help at ticket machines.',
        '- **Check your government\'s travel advice** for the destination before you go.',
    ],
    entry: (place) => [
        `Entry requirements${place ? ` for ${place}` : ''} depend on your passport, so I can't tell you the exact rules. Please check:`,
        '',
        '- **The official government or embassy website** for visas, visa waivers or electronic travel authorizations.',
        '- **Passport validity:** many countries want it valid for several months after you arrive, with blank pages.',
        '- **Proof of onward travel** or a hotel booking, which some countries ask for at the border.',
        '',
        'Apply early if a visa or authorization is needed; processing can take longer than expected.',
    ],
    itinerary: (place, trip) => [
        `Some tips for planning${place ? ` your days in ${place}` : ' your days'}:`,
        '',
        `- **Group sights by area,** so each day stays in one part of town${trip ? `. Your trip has ${tripDays(trip)} days, so use the Day tabs to place them` : ''}.`,
        '- **Plan one main thing per morning and afternoon,** and leave the evenings flexible.',
        '- **Keep the arrival day light;** jet lag and check-in take longer than you think.',
        '- **Book timed tickets** for popular museums or attractions ahead.',
        '- **Add a spare half-day** for rain, rest or something you discover on the way.',
    ],
    flights: (place, trip) => [
        `To find a good flight${place ? ` to ${place}` : ''}, tell me where you are flying from and when, for example *"Flights from SEA to HND on ${trip?.start || '2027-03-10'}"*, and I'll search for you.`,
        '',
        'Some general tips:',
        '- **Compare nearby dates and airports;** a day earlier or a different airport can be much cheaper.',
        '- **Book a few weeks to a few months ahead** for long-haul trips.',
        '- **Check the baggage allowance** before you compare prices; the cheapest fare may not include a checked bag.',
    ],
    general: (place) => [
        `Happy to help${place ? ` with your ${place} trip` : ''}! Some things I can help with:`,
        '',
        '- **Flights:** ask, for example, *"Flights from SEA to HND"* and I will search them.',
        '- **Packing, food, getting around, budget and safety** tips for your destination.',
        '- **Planning your days:** how to spread sights over the trip.',
        '',
        'What would you like to know?',
    ],
};

const timeOf = (value) => String(value || '').replace('T', ' ').slice(0, 16);

// The answer after a search: written only from what the flight service returned.
// closing: the last line (where the flights are and what to do with them).
function flightAnswer(call, result, closing = 'The flights are shown below; use **Add to Trip** to save one to your trip.') {
    const { origin, destination, departDate } = JSON.parse(call.function.arguments);
    const route = `${origin} → ${destination}${departDate ? ` on ${departDate}` : ''}`;
    if (result.error || !result.flights?.length) {
        return `I searched flights ${route} but ${result.error ? `the search failed (${result.error})` : 'found none'}. ` +
            'Try another date, or a nearby airport (for example HND instead of NRT).';
    }
    const [cheapest] = result.flights;
    const stops = cheapest.stops ? `${cheapest.stops} stop${cheapest.stops > 1 ? 's' : ''}` : 'nonstop';
    // Live results give each airport's local time ("2027-01-28 19:40"). Catalog flights only have a UTC time,
    // which the flight cards show in the reader's own time zone, so the answer leaves those times to the cards.
    const local = !String(cheapest.departs).includes('T');
    const times = local ? `, departing ${timeOf(cheapest.departs)} and arriving ${timeOf(cheapest.arrives)}` : '';
    return [
        `I searched flights ${route} (${result.source}) and found ${result.flights.length}.`,
        '',
        `The cheapest is **${cheapest.airline} ${cheapest.flight_number}** at **$${cheapest.price_usd.toFixed(2)}**${times} (${stops}).`,
        '',
        closing,
    ].join('\n');
}

// "... and add it to my trip": the traveler wants the found flight on their trip.
const wantsToAdd = (question) => /\b(add|put|save|book)\b[\s\S]*\b(trip|itinerary)\b/i.test(question);

// The tool calls made so far, each with its parsed result: [{ call, result }].
function toolHistory(messages) {
    const calls = new Map();
    for (const m of messages) for (const c of (m.role === 'assistant' && m.tool_calls) || []) calls.set(c.id, c);
    return messages
        .filter((m) => m.role === 'tool' && calls.has(m.tool_call_id))
        .map((m) => ({ call: calls.get(m.tool_call_id), result: JSON.parse(m.content) }));
}
const lastOf = (history, name) => [...history].reverse().find((h) => h.call.function.name === name);
const offers = (tools, name) => (tools || []).some((t) => t.function?.name === name);
const toolCall = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });

// A stand-in for the model call in agent.js: takes { messages, tools, tool_choice }, returns { content, tool_calls }.
// Like the real model it may chain both tools: search_flights, then add_flight_to_trip (which only proposes).
function mockCompletion() {
    return async ({ messages, tools, tool_choice }) => {
        const { question, topic, trip } = readPrompt(messages.find((m) => m.role === 'user')?.content);
        const history = toolHistory(messages);
        const search = lastOf(history, 'search_flights');
        const add = lastOf(history, 'add_flight_to_trip');

        // After the proposal: say what was found and that the traveler has to confirm it (or why that was not possible).
        if (add && search) {
            const closing = add.result.error
                ? `I couldn't set it up for your trip: ${add.result.error}. You can still use **Add to Trip** on a flight below.`
                : "I've prepared it for your trip: **confirm it in the card below** to add it. Nothing is added until you do.";
            return { content: flightAnswer(search.call, search.result, closing) };
        }
        // After a search: propose the cheapest flight if the traveler asked to add one, otherwise answer.
        if (search) {
            const [cheapest] = search.result.flights || [];
            if (cheapest && wantsToAdd(question) && tool_choice !== 'none' && offers(tools, 'add_flight_to_trip')) {
                return { content: '', tool_calls: [toolCall('mock-call-2', 'add_flight_to_trip', { flight_id: cheapest.id })] };
            }
            return { content: flightAnswer(search.call, search.result) };
        }

        const subject = subjectOf(question, topic);
        const airports = findAirports(question);
        const date = (question.match(/\b\d{4}-\d{2}-\d{2}\b/) || [])[0];

        if (subject === 'flights' && airports.length === 2 && tool_choice !== 'none') {
            const args = { origin: airports[0], destination: airports[1], ...(date && { departDate: date }) };
            return { content: '', tool_calls: [toolCall('mock-call-1', 'search_flights', args)] };
        }
        return { content: CANNED[subject](trip?.destination, trip).join('\n') };
    };
}

module.exports = { isMockMode, mockCompletion, readPrompt, findAirports, subjectOf, wantsToAdd, CANNED };

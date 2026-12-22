/** Russian for the texts of the engine's catalog (cron/blueprint_catalog.py), by their English text. An unknown text stays English. */
export const BLUEPRINT_TERMS_RU: Record<string, string> = {
  // Morning briefing
  'Morning briefing': 'Утренняя сводка',
  'A short daily briefing: cards that are overdue or due today, and what is new in your feeds.':
    'Каждое утро коротко: что просрочено и что на сегодня по всем направлениям, что нового в лентах.',
  // Important mail
  'Important-mail monitor': 'Важные письма',
  'Check your inbox periodically and ping you ONLY about mail that actually needs attention.':
    'Проверяет почту и пишет только о письмах, которые правда требуют внимания. Сначала включите почту: «Навыки и инструменты» → Apple Mail.',
  'How often?': 'Как часто?',
  '15': 'Каждые 15 минут',
  '30': 'Каждые 30 минут',
  '60': 'Каждый час',
  'Only notify me if the mail…': 'Сообщать, только если письмо…',
  'needs a reply today, is from my manager or family, or mentions a deadline':
    'требует ответа сегодня, пришло от руководителя или семьи либо в нём есть срок',
  // Weekly review
  'Weekly review': 'Итоги недели',
  "A weekly recap: what got done, what's still open, and what's coming up.":
    'Раз в неделю: что сделано, что ещё открыто и что впереди.',
  'Which day?': 'В какой день?',
  sunday: 'Воскресенье',
  monday: 'Понедельник',
  friday: 'Пятница',
  saturday: 'Суббота',
  // Workday start
  'Workday start reminder': 'Начало рабочего дня',
  'A weekday nudge with your top priorities.': 'По будням: одна-три главные задачи на сегодня.',
  // Custom reminder
  'Custom reminder': 'Своё напоминание',
  'A recurring reminder in your own words, on your schedule.':
    'Повторяющееся напоминание вашими словами и по вашему расписанию.',
  'Remind me to…': 'Напомнить…',
  'take a break and stretch': 'сделать перерыв и размяться',
  'Repeat on': 'Когда повторять',
  everyday: 'Каждый день',
  weekdays: 'По будням',
  weekends: 'По выходным',
  // Evening
  'Evening wind-down': 'Вечерний итог',
  'An end-of-day check-in: what got done, what is due tomorrow, and anything you should prep tonight.':
    'В конце дня: что сделано, что завтра и что стоит подготовить с вечера.',
  // News digest
  'Topic news digest': 'Новости по теме',
  'A recurring digest on a topic you care about — deduped against what was already sent, so only genuinely new items land.':
    'Подборка из интернета по вашей теме. Без повторов: приходит только новое.',
  'What topic?': 'Какая тема?',
  'AI and technology': 'ИИ и технологии',
  'How many bullets?': 'Сколько пунктов?',
  // Bills
  'Bills & renewals reminder': 'Платежи и продления',
  'A heads-up before a recurring payment, subscription renewal, or due date — so nothing auto-charges by surprise.':
    'Предупреждает о платеже или продлении подписки, чтобы деньги не списались неожиданно.',
  "What's due?": 'Что оплатить или продлить?',
  'my streaming subscription renews soon': 'скоро продлевается подписка на кино',
  // Habit
  'Habit check-in': 'Привычка',
  'A recurring nudge to keep a habit on track and reflect on whether you did it.':
    'Спрашивает, получилось ли сегодня, и поддерживает.',
  'Which habit?': 'Какая привычка?',
  '20 minutes of reading': '20 минут чтения',
  // Hydration
  'Hydration & movement nudge': 'Вода и разминка',
  'A periodic nudge during the day to drink water, stand up, and stretch.':
    'По будням в течение дня напоминает попить воды, встать и размяться.',
  'Start hour': 'С какого часа',
  'End hour': 'До какого часа',
  // Meal plan
  'Weekly meal plan': 'Меню на неделю',
  'A weekly meal plan plus a consolidated grocery list, tuned to your diet and how much time you have to cook.':
    'Меню на неделю и общий список покупок с учётом питания и времени на готовку.',
  'Diet?': 'Питание',
  'no restrictions': 'Без ограничений',
  vegetarian: 'Вегетарианское',
  vegan: 'Веганское',
  'high-protein': 'Много белка',
  'low-carb': 'Мало углеводов',
  'Meals per day?': 'Что планировать?',
  'dinner only': 'Только ужин',
  'lunch and dinner': 'Обед и ужин',
  'all three': 'Завтрак, обед и ужин',
  'Cooking effort?': 'Сколько готовить?',
  quick: 'Быстро',
  medium: 'Средне',
  ambitious: 'С размахом',
  // Learning
  'Daily learning drip': 'Урок дня',
  'One bite-sized lesson a day on a topic you want to learn, building progressively over time.':
    'Один короткий урок в день по вашей теме, от простого к сложному.',
  'Learn about…': 'Что изучать?',
  'Spanish vocabulary': 'испанские слова',
  // Reflection
  'Gratitude & reflection prompt': 'Мысли в конце дня',
  'A gentle evening prompt to reflect on the day and note what went well.':
    'Вечером предлагает вспомнить день и отметить, что получилось.',
  // On this day
  'On-this-day discovery': 'Факт дня',
  'A daily dose of curiosity: a notable historical event, fact, or word for the day.':
    'Каждый день что-нибудь любопытное: событие, факт или слово.',
  'What kind?': 'Что именно?',
  'on this day in history': 'Этот день в истории',
  'word of the day': 'Слово дня',
  'science fact': 'Научный факт',
  'quote of the day': 'Цитата дня',
  'hours between nudges': 'часов между напоминаниями',
  // Shared
  // Clear without a hint in Russian.
  'minutes between checks': '',
  'first hour of the active window (24h)': '',
  'last hour of the active window (24h)': '',
  'What time?': 'Во сколько?',
  'Where to deliver?': 'Куда присылать?'
}

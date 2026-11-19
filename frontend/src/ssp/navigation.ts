const groups = [
  {title:"Консалтинг", keys:["consulting", "diagnosis", "choice"]},
  {title:"Стратегия и показатели", keys:["strategy", "swot", "pest", "dashboard", "execution"]},
  {title:"Процессы и продукция", keys:["processes", "pp719"]},
  {title:"Компания и проект", keys:["company", "settings"]},
  {title:"Моделирование и связи", keys:["ksu", "model", "graph"]},
];

export function groupNavigation<T extends readonly string[]>(items: readonly T[]) {
  const known = new Set(groups.flatMap(group => group.keys));
  return groups.map((group, index) => ({title:group.title,
    items:items.filter(item => group.keys.includes(item[0]) ||
      (index === groups.length - 1 && !known.has(item[0]))),
  })).filter(group => group.items.length);
}

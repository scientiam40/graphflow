const groups = [
  {title:"Рабочий стол", keys:["overview"]},
  {title:"Консалтинг", keys:["consulting", "diagnosis", "choice"]},
  {title:"Стратегия и показатели", keys:["strategy", "swot", "pest", "dashboard", "execution", "governance", "acceptance"]},
  {title:"Процессы и продукция", keys:["processes", "implementation", "pp719", "shared719"]},
  {title:"Компания и проект", keys:["organization", "company", "settings"]},
  {title:"Моделирование и связи", keys:["ksu", "model", "graph"]},
];

export function groupNavigation<T extends readonly string[]>(items: readonly T[]) {
  const known = new Set(groups.flatMap(group => group.keys));
  return groups.map((group, index) => ({title:group.title,
    items:items.filter(item => group.keys.includes(item[0]) ||
      (index === groups.length - 1 && !known.has(item[0]))),
  })).map(group => ({...group,items:[...group.items].sort((a,b)=>{const keys=groups.find(g=>g.title===group.title)!.keys;const x=keys.indexOf(a[0]);const y=keys.indexOf(b[0]);return (x<0?999:x)-(y<0?999:y);})})).filter(group => group.items.length);
}

// Synthetic data for browser tests ONLY; never run against remote data.
const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
console.log(`INSERT INTO editions (id,number,release_date,status) VALUES ('local-test',1,'${date}','draft');`);
for(let p=1;p<=5;p++){
 const category=['Книги і друк','Міське господарство','Меблі й побут','Культура і події','Транспорт'][p-1];
 console.log(`INSERT INTO challenges VALUES ('test-${p}','UA-2000-01-01-00000${p}-a','fixture-${p}','Тестовий товар ${p}','2 тестові одиниці','Тестовий замовник','Тестова організація','${category}',100000,'UAH','https://prozorro.gov.ua/tender/UA-2000-01-01-00000${p}-a','2000-01-01','{}',${p},${p===5?1:0},'approved','2000-01-01');`);
 console.log(`INSERT INTO edition_challenges VALUES ('local-test','test-${p}',${p});`);
}
console.log("UPDATE editions SET status='scheduled' WHERE id='local-test';");

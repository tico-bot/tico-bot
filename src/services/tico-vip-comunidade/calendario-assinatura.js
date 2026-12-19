'use strict';

function addCalendarMonths(value, months = 1) {
  const date = new Date(value);
  const count = Number(months);
  if (Number.isNaN(date.getTime()) || !Number.isInteger(count) || count < 1) {
    throw new TypeError('Data ou duração inválida para vencimento comunitário.');
  }
  const day = date.getDate();
  const targetMonth = date.getMonth() + count;
  const lastDay = new Date(date.getFullYear(), targetMonth + 1, 0).getDate();
  date.setDate(1);
  date.setMonth(targetMonth);
  date.setDate(Math.min(day, lastDay));
  return date;
}

module.exports = { addCalendarMonths };

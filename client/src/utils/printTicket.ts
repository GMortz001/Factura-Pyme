import { Capacitor } from '@capacitor/core';
import type { OrderItemDetail, PaymentRecord } from '../types';
import { formatColombiaTime, formatCop, formatPaymentMethodLabel } from './format';

export interface PrintableTicketOrder {
  sessionId: number;
  ticketNumber?: number | null;
  tableLabel: string;
  openedAt: string;
  closedAt?: string | null;
  items: readonly OrderItemDetail[];
  payments: readonly PaymentRecord[];
  serviceTipCop: number;
  totalCop: number;
}

function cleanText(value: string): string {
  return Array.from(value, (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : character;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapText(value: string, width: number): string[] {
  const words = cleanText(value).split(' ').filter(Boolean);
  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    if (word.length > width) {
      if (line) {
        lines.push(line);
        line = '';
      }
      for (let offset = 0; offset < word.length; offset += width) {
        lines.push(word.slice(offset, offset + width));
      }
      continue;
    }

    if (line.length > 0 && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }

  if (line) lines.push(line);
  return lines;
}

function pairLine(label: string, value: string, width: number): string[] {
  const left = cleanText(label);
  const right = cleanText(value);
  if (left.length + right.length + 1 <= width) {
    return [`${left}${' '.repeat(width - left.length - right.length)}${right}`];
  }
  return [...wrapText(left, width), ...wrapText(right, width)];
}

function centerLine(value: string, width: number): string {
  const text = cleanText(value).slice(0, width);
  const padding = Math.max(0, width - text.length);
  return `${' '.repeat(Math.floor(padding / 2))}${text}${' '.repeat(
    Math.ceil(padding / 2)
  )}`;
}

function buildTicketText(order: PrintableTicketOrder, width: number): string {
  const activeItems = order.items.filter((item) => item.prep_status !== 'CANCELLED');
  const timestamp = order.closedAt ?? order.openedAt;
  const ticketCode =
    typeof order.ticketNumber === 'number' &&
    Number.isInteger(order.ticketNumber) &&
    order.ticketNumber > 0
      ? String(order.ticketNumber).padStart(4, '0')
      : `Cuenta #${order.sessionId}`;
  const lines = [
    centerLine('BUONA PIZZA', width),
    centerLine('NIT 66852083-7', width),
    '-'.repeat(width),
    ...pairLine('Ticket', ticketCode, width),
    ...wrapText(`Mesa: ${order.tableLabel}`, width),
    ...wrapText(
      `${new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'medium',
        timeZone: 'America/Bogota',
      }).format(new Date(timestamp))} ${formatColombiaTime(timestamp)}`,
      width
    ),
    '-'.repeat(width),
  ];

  for (const item of activeItems) {
    lines.push(...wrapText(`${item.quantity}x ${item.product_name_snapshot}`, width));
    lines.push(...pairLine('  Valor', formatCop(item.subtotal_cop), width));
    if (item.notes?.trim()) {
      lines.push(...wrapText(`  Nota: ${item.notes}`, width));
    }
  }

  const subtotalCop = activeItems.reduce((sum, item) => sum + item.subtotal_cop, 0);
  lines.push('-'.repeat(width));
  lines.push(...pairLine('Subtotal', formatCop(subtotalCop), width));
  if (order.serviceTipCop > 0) {
    lines.push(...pairLine('Propina', formatCop(order.serviceTipCop), width));
  }
  lines.push(...pairLine('TOTAL', formatCop(order.totalCop), width));
  lines.push('-'.repeat(width));
  lines.push('METODO DE PAGO');

  if (order.payments.length === 0) {
    lines.push(...wrapText('Pendiente', width));
  } else {
    for (const payment of order.payments) {
      const method = formatPaymentMethodLabel(payment.method, payment.payment_channel);
      const payer = payment.payer_label?.trim();
      if (payer) lines.push(...wrapText(payer, width));
      lines.push(...pairLine(method, formatCop(payment.amount_cop), width));
    }
  }

  lines.push('-'.repeat(width));
  return lines.join('\n');
}

export function printTicket(order: PrintableTicketOrder, characterWidth = 42): boolean {
  if (Capacitor.isNativePlatform()) return false;

  const width = Number.isFinite(characterWidth)
    ? Math.min(42, Math.max(32, Math.floor(characterWidth)))
    : 42;
  const pageWidthMm = width <= 40 ? 76 : 80;
  document.getElementById('ticket-print-root')?.remove();
  document.getElementById('ticket-print-page-style')?.remove();

  const printStyle = document.createElement('style');
  printStyle.id = 'ticket-print-page-style';
  printStyle.textContent = `@page { size: ${pageWidthMm}mm auto; margin: 0; }`;

  const ticket = document.createElement('pre');
  ticket.id = 'ticket-print-root';
  ticket.textContent = buildTicketText(order, width);
  ticket.style.width = `${pageWidthMm}mm`;

  document.head.append(printStyle);
  document.body.append(ticket);

  const cleanup = (): void => {
    ticket.remove();
    printStyle.remove();
  };
  window.addEventListener('afterprint', cleanup, { once: true });

  try {
    window.print();
  } catch (error) {
    window.removeEventListener('afterprint', cleanup);
    cleanup();
    throw error;
  }

  return true;
}

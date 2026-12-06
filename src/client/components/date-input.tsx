/**
 * Campos de data e hora em pt-BR, sem depender do locale do navegador.
 *
 * O input nativo type="date" renderiza MM/DD/AAAA e o type="time" mostra AM/PM
 * quando o celular está em en-US — e 06/12/2026 virava 12 de junho na tela.
 * Estes campos são texto com máscara DD/MM/AAAA e HH:MM (24h) e só devolvem
 * valores válidos para o pai, que continua guardando ISO (AAAA-MM-DD / HH:MM).
 */
import { useEffect, useState } from "preact/hooks";
import { Input } from "@/components/ui/input";
import {
  formatDateBR, parseDateBR, formatISODateBR, formatTimeBR, isValidTimeBR,
} from "../../shared/format";

interface DateInputProps {
  id?: string;
  /** Data em ISO (AAAA-MM-DD). Vazio = sem data. */
  value: string;
  onChange: (iso: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function DateInput({ id, value, onChange, ariaLabel, className }: DateInputProps) {
  const [text, setText] = useState(() => formatISODateBR(value));
  useEffect(() => { setText(formatISODateBR(value)); }, [value]);

  return (
    <Input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder="DD/MM/AAAA"
      aria-label={ariaLabel}
      className={className}
      value={text}
      onChange={(e) => {
        const masked = formatDateBR((e.target as HTMLInputElement).value);
        setText(masked);
        const iso = parseDateBR(masked);
        if (iso) onChange(iso);
      }}
      onBlur={() => {
        // Data incompleta ou inexistente volta para a última válida.
        if (!parseDateBR(text)) setText(formatISODateBR(value));
      }}
    />
  );
}

interface TimeInputProps {
  id?: string;
  /** Hora em 24h (HH:MM). */
  value: string;
  onChange: (time: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function TimeInput({ id, value, onChange, ariaLabel, className }: TimeInputProps) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);

  return (
    <Input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder="HH:MM"
      aria-label={ariaLabel}
      className={className}
      value={text}
      onChange={(e) => {
        const masked = formatTimeBR((e.target as HTMLInputElement).value);
        setText(masked);
        if (isValidTimeBR(masked)) onChange(masked);
      }}
      onBlur={() => {
        if (!isValidTimeBR(text)) setText(value);
      }}
    />
  );
}

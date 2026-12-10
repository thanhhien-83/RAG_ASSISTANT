import React, { useMemo, useState } from 'react';
import { Terminal, Check, Copy, Info } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface CliBlockProps {
  code: string;
  label?: string;
}

interface ParsedCliLine {
  id: string;
  displayText: string;
  copyText: string;
  isCommand: boolean;
}

const VIETNAMESE_DIACRITIC_RE =
  /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i;

const CLI_PROMPT_PREFIX_RE =
  /^(?:[A-Za-z0-9_-]{1,24}(?:\([a-zA-Z0-9_\-.]+\))?[#>]\s*)/;

const CLI_COMMAND_START_RE =
  /^(?:show|ping|traceroute|tracert|ipconfig|nslookup|arp|telnet|ssh|enable|disable|configure|conf\s+t|interface|int\s+|router\s+|ip\s+|ipv6\s+|no\s+|switchport|vlan\s+|name\s+|spanning-tree|channel-group|channel-protocol|standby|encapsulation|network\s+|neighbor\s+|router-id|area\s+|passive-interface|default-information|redistribute|version\s+|auto-summary|access-list|access-class|line\s+|login|password\s+|secret\s+|enable\s+|username\s+|service\s+|crypto\s+|hostname\s+|banner\s+|description\s+|bandwidth\s+|clock\s+rate|duplex\s+|speed\s+|shutdown|exit|end|copy\s+|write|wr\b|clear\s+|reload|debug\s+|undebug\s+|ntp\s+|snmp-server|vtp\s+|mls\s+|storm-control|errdisable|track\s+|time-range|key\s+chain|key\s+\d|key-string|host\s+|client-identifier|hardware-address|default-router|dns-server|domain-name|lease\s+)\b/i;

function stripCliPrompt(cmd: string): string {
  return cmd.replace(CLI_PROMPT_PREFIX_RE, '').trim();
}

function isPureCliCommand(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.startsWith('!') || s.startsWith('#') || s.startsWith('//')) {
    return false;
  }
  const hasPrompt = CLI_PROMPT_PREFIX_RE.test(s);
  const body = stripCliPrompt(s);
  if (!body) return false;

  if (hasPrompt && !VIETNAMESE_DIACRITIC_RE.test(body.split(/\s+/)[0] || '')) {
    return true;
  }

  if (CLI_COMMAND_START_RE.test(body)) {
    // Các lệnh cấu hình chuẩn không chứa tiếng Việt có dấu (ngoại trừ lệnh đặt tên/mô tả)
    if (
      /^(?:description|name|banner|remark|hostname)\b/i.test(body) ||
      !VIETNAMESE_DIACRITIC_RE.test(body)
    ) {
      return true;
    }
  }

  return false;
}

function parseCliBlockContent(rawCode: string): ParsedCliLine[] {
  const cleaned = (rawCode || '').trim();
  if (!cleaned) return [];

  const preliminarySegments: string[] = [];

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Nếu là dòng lệnh CLI thuần túy không có dấu chấm phẩy nối nhiều lệnh
    if (isPureCliCommand(line) && !line.includes('; ')) {
      preliminarySegments.push(line);
      continue;
    }

    // Tách câu văn xuôi tiếng Việt có chứa dấu ':' dẫn vào chuỗi lệnh CLI
    // VD: "Trên thiết bị R-Edge, xác minh bằng lệnh chỉ đọc: show running-config ...; show cdp neighbors. Chưa áp dụng..."
    let working = line;
    const colonIdx = working.indexOf(':');
    if (colonIdx > 0 && colonIdx < working.length - 2) {
      const beforeColon = working.slice(0, colonIdx + 1).trim();
      const afterColon = working.slice(colonIdx + 1).trim();
      if (
        VIETNAMESE_DIACRITIC_RE.test(beforeColon) &&
        !isPureCliCommand(beforeColon)
      ) {
        const firstAfterPart = afterColon.split(/[;]/)[0].trim();
        if (isPureCliCommand(firstAfterPart)) {
          preliminarySegments.push(beforeColon);
          working = afterColon;
        }
      }
    }

    // Tách phần câu tiếng Việt phía sau dấu chấm '. ' khỏi lệnh CLI phía trước
    // (Bảo vệ địa chỉ IP x.x.x.x hoặc sub-interface Gi0/0.10 vì sau dấu chấm của IP/subif không có khoảng trắng)
    const dotSplitParts = working.split(/\.\s+(?=[A-ZÀÁẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬĐÈÉẺẼẸÊẾỀỂỄỆÌÍỈĨỊÒÓỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÙÚỦŨỤƯỨỪỬỮỰỲÝỶỸỴ])/);
    for (let dIdx = 0; dIdx < dotSplitParts.length; dIdx++) {
      let part = dotSplitParts[dIdx].trim();
      if (!part) continue;
      if (
        dIdx < dotSplitParts.length - 1 &&
        VIETNAMESE_DIACRITIC_RE.test(part) &&
        !isPureCliCommand(part) &&
        !part.endsWith('.')
      ) {
        part = `${part}.`;
      }

      // Tách theo dấu chấm phẩy '; ' nếu bên trong chứa các lệnh CLI nối tiếp nhau
      if (part.includes(';')) {
        const semiParts = part
          .split(/\s*;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
        const hasAnyCli = semiParts.some((sp) =>
          isPureCliCommand(sp.replace(/\.$/, '')),
        );
        if (hasAnyCli) {
          for (const sp of semiParts) {
            const strippedDot = sp.replace(/\.$/, '').trim();
            if (isPureCliCommand(strippedDot)) {
              preliminarySegments.push(strippedDot);
            } else {
              preliminarySegments.push(sp);
            }
          }
          continue;
        }
      }

      // Kiểm tra trường hợp viết nối các lệnh bằng dấu phẩy: "configure terminal, interface Gi0/0, ip ospf ..., end"
      if (part.includes(',')) {
        const commaParts = part
          .split(/\s*,\s*/)
          .map((s) => s.replace(/^(?:rồi|và|hoặc)\s+/i, '').trim())
          .filter(Boolean);
        if (
          commaParts.length >= 2 &&
          commaParts.every((cp) => isPureCliCommand(cp.replace(/\.$/, '')))
        ) {
          for (const cp of commaParts) {
            preliminarySegments.push(cp.replace(/\.$/, '').trim());
          }
          continue;
        }
      }

      const trimmedTrailingDot = part.replace(/\.$/, '').trim();
      if (isPureCliCommand(trimmedTrailingDot)) {
        preliminarySegments.push(trimmedTrailingDot);
      } else {
        preliminarySegments.push(part);
      }
    }
  }

  return preliminarySegments.map((seg, idx) => {
    const isCmd = isPureCliCommand(seg);
    return {
      id: `line_${idx}`,
      displayText: seg,
      copyText: isCmd ? stripCliPrompt(seg) : seg,
      isCommand: isCmd,
    };
  });
}

export const CliBlock: React.FC<CliBlockProps> = ({
  code,
  label = 'Cisco IOS CLI Console',
}) => {
  const [copiedLineId, setCopiedLineId] = useState<string | null>(null);
  const { showToast } = useTheme();

  const parsedLines = useMemo(() => parseCliBlockContent(code), [code]);
  const hasAnyCommand = useMemo(
    () => parsedLines.some((l) => l.isCommand),
    [parsedLines],
  );

  const handleCopySingleCommand = async (
    e: React.MouseEvent<HTMLButtonElement>,
    line: ParsedCliLine,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (!line.isCommand) return;
    try {
      await navigator.clipboard.writeText(line.copyText);
      setCopiedLineId(line.id);
      showToast(`Đã copy lệnh: ${line.copyText}`, 'success');
      setTimeout(() => {
        setCopiedLineId((prev) => (prev === line.id ? null : prev));
      }, 1800);
    } catch {
      showToast('Không thể sao chép tự động. Vui lòng bôi đen để copy.', 'error');
    }
  };

  return (
    <div className="my-2.5 rounded-xl overflow-hidden bg-slate-950 border border-slate-800 shadow-md text-slate-100">
      {/* Header (Đã bỏ nút Copy Tất Cả, thay bằng chỉ dẫn bấm 1 lần vào lệnh để copy) */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-900 dark:bg-slate-900/90 border-b border-slate-800 text-xs">
        <div className="flex items-center gap-2 font-mono font-semibold text-sky-400 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="truncate">{label}</span>
        </div>
        {hasAnyCommand && (
          <span className="text-[10px] text-slate-400 italic shrink-0">
            Bấm vào từng lệnh để copy
          </span>
        )}
      </div>

      {/* Danh sách từng dòng lệnh / ghi chú */}
      <div className="p-2.5 sm:p-3 space-y-1.5 text-xs sm:text-[13px]">
        {parsedLines.map((line) => {
          if (!line.isCommand) {
            return (
              <div
                key={line.id}
                className="flex items-start gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900/70 text-slate-300 font-sans text-xs leading-relaxed border border-slate-800/80"
              >
                <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>{line.displayText}</span>
              </div>
            );
          }

          const isCopied = copiedLineId === line.id;
          return (
            <button
              key={line.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => handleCopySingleCommand(e, line)}
              title={`Bấm để copy lệnh: ${line.copyText}`}
              className={`w-full group flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg font-mono text-left transition border ${
                isCopied
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-900/50 hover:bg-sky-500/15 text-emerald-400 border-slate-800/70 hover:border-sky-500/40 cursor-pointer active:scale-[0.99]'
              }`}
            >
              <code className="break-all leading-relaxed">{line.displayText}</code>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-sans font-semibold shrink-0 transition ${
                  isCopied
                    ? 'bg-emerald-600 text-white opacity-100'
                    : 'bg-slate-800 text-slate-300 opacity-0 group-hover:opacity-100'
                }`}
              >
                {isCopied ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>Đã copy</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

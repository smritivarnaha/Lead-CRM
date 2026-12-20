"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { format, formatDistanceToNow, addHours, isPast } from "date-fns";
import { Clock, ChevronDown, Phone, Mail, CheckCircle2, ArrowRight, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import { updateLeadFollowup, updateLeadStatus, deleteLead, bulkDeleteLeads } from "@/actions/leads";
import { useActiveProfile } from "@/components/providers/ActiveProfileProvider";

const LeadDetailsModal = dynamic(
  () => import("./LeadDetailsModal").then((m) => m.LeadDetailsModal),
  { ssr: false }
);

const STAGE_STYLE: Record<string, any> = {
  NEW:         { label: "New Lead",         ring: "border-blue-500",   fill: "bg-transparent", text: "text-blue-500" },
  CONTACTED:   { label: "Contacted",        ring: "border-amber-500",  fill: "bg-transparent", text: "text-amber-500" }, 
  BUSY:        { label: "Busy / No Answer", ring: "border-slate-500",  fill: "bg-transparent", text: "text-slate-500" },
  FOLLOW_UP:   { label: "Follow Up Later",  ring: "border-orange-500", fill: "bg-transparent", text: "text-orange-500" },
  CONVERTED:   { label: "Converted",        ring: "border-green-500",  fill: "bg-green-500",   text: "text-green-500" },
  LOST:        { label: "Junk / Lost",      ring: "border-red-500",    fill: "bg-red-500",     text: "text-red-500" },
};

function FollowupTimeSelector({ lead, onUpdate }: { lead: any, onUpdate: (leadId: string, date: Date | null) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  const handleSetTime = async (hours: number) => {
    setIsOpen(false);
    const nextTime = addHours(new Date(), hours);
    onUpdate(lead.id, nextTime);
    
    // Optimistic toast
    toast.success(`Follow-up set for ${format(nextTime, "MMM d, h:mm a")}`);
    
    try {
      const res = await updateLeadFollowup(lead.id, nextTime);
      if (!res.success) throw new Error("Failed");
    } catch {
      toast.error("Failed to update follow-up time. Please try again.");
    }
  };

  const isOverdue = lead.followUpAt && isPast(new Date(lead.followUpAt));

  return (
    <div className="relative" ref={ref}>
      <button 
        type="button"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setIsOpen(!isOpen); }}
        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-colors text-[13px] font-medium w-full justify-between ${
          lead.followUpAt 
            ? isOverdue 
              ? "bg-red-50 border-red-200 text-red-700 hover:bg-red-100"
              : "bg-orange-50 border-orange-200 text-orange-700 hover:bg-orange-100"
            : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
        }`}
      >
        <div className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5" />
          {lead.followUpAt ? (
            isOverdue ? "Overdue" : formatDistanceToNow(new Date(lead.followUpAt), { addSuffix: true })
          ) : "Set Follow-up"}
        </div>
        <ChevronDown className="h-3 w-3 opacity-50" />
      </button>

      {isOpen && (
        <div className="absolute top-full left-0 mt-1 w-48 bg-white border border-slate-200 shadow-xl rounded-xl p-1 z-50">
          <div className="px-2 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">Quick Snooze</div>
          <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSetTime(1); }} className="w-full text-left px-3 py-2 text-[13px] hover:bg-slate-50 rounded-md text-slate-700">+ 1 Hour</button>
          <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSetTime(24); }} className="w-full text-left px-3 py-2 text-[13px] hover:bg-slate-50 rounded-md text-slate-700">+ 1 Day (Tomorrow)</button>
          <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSetTime(24 * 3); }} className="w-full text-left px-3 py-2 text-[13px] hover:bg-slate-50 rounded-md text-slate-700">+ 3 Days</button>
          <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSetTime(24 * 7); }} className="w-full text-left px-3 py-2 text-[13px] hover:bg-slate-50 rounded-md text-slate-700">+ 1 Week</button>
        </div>
      )}
    </div>
  );
}

export function FollowupsView({ initialLeads }: { initialLeads: any[] }) {
  const router = useRouter();
  const { activeWebsiteId } = useActiveProfile();
  const [leads, setLeads] = useState(initialLeads);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [selectedLead, setSelectedLead] = useState<any | null>(null);

  useEffect(() => {
    setLeads(initialLeads);
  }, [initialLeads]);

  useEffect(() => {
    setSelectedLeadIds([]);
  }, [activeWebsiteId]);

  const borderClass = "border-[#E8E4F3]";
  const trHeightClass = "h-[46px]";

  const visibleLeads = activeWebsiteId
    ? leads.filter((l) => l.websiteId === activeWebsiteId)
    : leads;

  // Sort leads: Overdue first, then upcoming, then no follow-up date
  const sortedLeads = [...visibleLeads].sort((a, b) => {
    if (!a.followUpAt && !b.followUpAt) return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (!a.followUpAt) return 1;
    if (!b.followUpAt) return -1;
    return new Date(a.followUpAt).getTime() - new Date(b.followUpAt).getTime();
  });

  const handleUpdateFollowup = (id: string, date: Date | null) => {
    setLeads((prev) => prev.map((l) => (l.id === id ? { ...l, followUpAt: date } : l)));
  };

  const handleMarkResolved = async (leadId: string, terminalStatus: string) => {
    setLeads((prev) => prev.filter((l) => l.id !== leadId));
    setSelectedLeadIds((prev) => prev.filter((id) => id !== leadId));
    toast.success(`Lead marked as ${STAGE_STYLE[terminalStatus]?.label}`);
    const res = await updateLeadStatus(leadId, terminalStatus);
    if (!res.success) {
      toast.error(res.error || "Failed to update lead status.");
    }
  };

  const allVisibleSelected =
    sortedLeads.length > 0 && sortedLeads.every((l) => selectedLeadIds.includes(l.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(sortedLeads.map((l) => l.id));
      setSelectedLeadIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedLeadIds(sortedLeads.map((l) => l.id));
    }
  };

  const toggleSelectLead = (id: string) => {
    if (selectedLeadIds.includes(id)) setSelectedLeadIds((prev) => prev.filter((lId) => lId !== id));
    else setSelectedLeadIds((prev) => [...prev, id]);
  };

  const handleSingleDelete = async (lead: any) => {
    if (
      !confirm(
        `Delete lead "${lead.fullName || "Unknown"}" permanently? This action cannot be undone.`
      )
    ) {
      return;
    }

    try {
      const res = await deleteLead(lead.id);
      if (res.success) {
        setLeads((prev) => prev.filter((l) => l.id !== lead.id));
        setSelectedLeadIds((prev) => prev.filter((id) => id !== lead.id));
        setSelectedLead((prev: any) => (prev && prev.id === lead.id ? null : prev));
        toast.success("Lead deleted permanently.");
      } else {
        toast.error(res.error || "Failed to delete lead.");
      }
    } catch {
      toast.error("An error occurred while deleting lead.");
    }
  };

  const handleBulkDelete = async () => {
    if (selectedLeadIds.length === 0) return;
    const idsToDelete = [...selectedLeadIds];
    const count = idsToDelete.length;
    if (
      !confirm(
        `Are you sure you want to delete ${count} follow-up lead${count === 1 ? "" : "s"}? This action cannot be undone.`
      )
    )
      return;

    try {
      const res = await bulkDeleteLeads(idsToDelete);
      if (res.success) {
        const deletedSet = new Set(idsToDelete);
        setLeads((prev) => prev.filter((l) => !deletedSet.has(l.id)));
        setSelectedLead((prev: any) => (prev && deletedSet.has(prev.id) ? null : prev));
        setSelectedLeadIds([]);
        toast.success(`Successfully deleted ${count} lead${count === 1 ? "" : "s"}.`);
      } else {
        toast.error(res.error || "Failed to delete leads.");
      }
    } catch {
      toast.error("An error occurred while deleting leads.");
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[#1A1523] tracking-tight">Active Follow-ups</h1>
          <p className="text-slate-500 text-sm mt-1">Manage leads that require your attention and keep them moving.</p>
        </div>
      </div>

      <div className={`bg-white rounded-2xl border ${borderClass} shadow-sm overflow-hidden`}>
        <div className="overflow-x-auto min-h-[500px] pb-48">
          <table className="w-full text-left whitespace-nowrap" style={{ borderCollapse: "separate", borderSpacing: 0 }}>
            <thead className="text-[11px] font-bold text-slate-400 uppercase tracking-wider bg-white sticky top-0 z-10">
              <tr className={`border-b ${borderClass} ${trHeightClass}`}>
                <th className={`w-[40px] px-4 py-0 border-r ${borderClass}`}>
                  <div className="flex items-center justify-center">
                    <input 
                      type="checkbox" 
                      className="rounded-sm border-slate-300 text-[#7C3AED] focus:ring-[#7C3AED]"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAll}
                    />
                  </div>
                </th>
                <th className={`w-[220px] px-4 py-0 border-r ${borderClass} hover:bg-[#F3F0FF]`}>
                  <div className="flex items-center justify-between">LEAD</div>
                </th>
                <th className={`w-[200px] px-4 py-0 border-r ${borderClass} hover:bg-[#F3F0FF]`}>
                  <div className="flex items-center justify-between">CONTACT</div>
                </th>
                <th className={`w-[155px] px-4 py-0 border-r ${borderClass} hover:bg-[#F3F0FF]`}>
                  <div className="flex items-center justify-between">STATUS</div>
                </th>
                <th className={`w-[180px] px-4 py-0 border-r ${borderClass} hover:bg-[#F3F0FF]`}>
                  <div className="flex items-center justify-between">NEXT FOLLOW-UP</div>
                </th>
                <th className={`w-[125px] px-0 py-0 ${borderClass}`}>
                  <div className="flex items-center justify-center">RESOLVE</div>
                </th>
              </tr>
            </thead>
            <tbody className="text-[12.5px] divide-y divide-[#E8E4F3]">
              {sortedLeads.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                    <CheckCircle2 className="h-10 w-10 text-green-400 mx-auto mb-3" />
                    <p className="text-[15px] font-medium text-slate-700">All caught up!</p>
                    <p className="text-[13px] mt-1">No active leads require follow-up right now.</p>
                  </td>
                </tr>
              ) : (
                sortedLeads.map(lead => {
                  const stage = STAGE_STYLE[lead.status] || STAGE_STYLE.NEW;
                  return (
                    <tr key={lead.id} className={`${trHeightClass} border-b hover:bg-[#F7F5FF] transition-colors group`}>
                      <td className={`px-4 py-0 border-r text-center ${borderClass}`}>
                        <input 
                          type="checkbox" 
                          className="rounded-sm border-slate-300 text-[#7C3AED] focus:ring-[#7C3AED]"
                          checked={selectedLeadIds.includes(lead.id)}
                          onChange={() => toggleSelectLead(lead.id)}
                        />
                      </td>
                      <td className={`px-4 py-1 border-r ${borderClass}`}>
                        <button 
                          onClick={() => setSelectedLead(lead)}
                          className="font-bold text-[#1A1523] text-[12.5px] hover:text-[#7C3AED] transition-colors truncate block"
                        >
                          {lead.fullName}
                        </button>
                        <div className="text-[10.5px] text-[#9CA3AF] mt-0.5">
                          Added {formatDistanceToNow(new Date(lead.createdAt), { addSuffix: true })}
                        </div>
                      </td>
                      <td className={`px-4 py-1 border-r ${borderClass}`}>
                        <div className="flex flex-col gap-0.5 text-[11.5px] text-[#6B7280]">
                          {lead.phone ? <div className="flex items-center gap-1.5"><Phone className="h-3 w-3" /> {lead.phone}</div> : <span className="text-[#9CA3AF] italic text-[11px]">No phone</span>}
                          {lead.email ? <div className="flex items-center gap-1.5"><Mail className="h-3 w-3" /> <span className="truncate max-w-[150px]">{lead.email}</span></div> : <span className="text-[#9CA3AF] italic text-[11px]">No email</span>}
                        </div>
                      </td>
                      <td className={`px-4 py-0 border-r ${borderClass}`}>
                        <div className="flex items-center gap-2">
                          <div className={`h-2 w-2 rounded-full border-2 ${stage.ring} ${stage.fill}`} />
                          <span className="font-semibold text-[#1A1523] text-[11.5px]">{stage.label}</span>
                        </div>
                      </td>
                      <td className={`px-4 py-0 border-r ${borderClass}`}>
                        <FollowupTimeSelector lead={lead} onUpdate={handleUpdateFollowup} />
                      </td>
                      <td className={`px-3 py-0 ${borderClass}`}>
                        <div className="flex items-center justify-center gap-1.5 opacity-100 sm:opacity-80 sm:group-hover:opacity-100 transition-opacity">
                          <button 
                            type="button"
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleMarkResolved(lead.id, "CONVERTED"); }}
                            className="h-7 w-7 rounded border border-green-200 bg-green-50 text-green-600 flex items-center justify-center hover:bg-green-100 transition-colors cursor-pointer"
                            title="Mark Converted"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                          </button>
                          <button 
                            type="button"
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleMarkResolved(lead.id, "LOST"); }}
                            className="h-7 w-7 rounded border border-amber-200 bg-amber-50 text-amber-700 flex items-center justify-center hover:bg-amber-100 transition-colors cursor-pointer"
                            title="Mark Junk/Lost"
                          >
                            <ArrowRight className="h-4 w-4 transform rotate-45" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSingleDelete(lead); }}
                            className="h-7 w-7 rounded border border-[#E8E4F3] bg-white text-slate-400 flex items-center justify-center hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 transition-colors cursor-pointer"
                            title="Delete Lead Permanently"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedLeadIds.length > 0 && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 bg-[#1A1523] text-white px-4 py-3 rounded-full shadow-2xl flex items-center gap-3 z-50 animate-in slide-in-from-bottom-5">
          <span className="text-[13px] font-semibold bg-white/10 px-2.5 py-1 rounded-full">
            {selectedLeadIds.length} selected
          </span>
          <div className="h-4 w-px bg-white/20" />
          <button
            type="button"
            className="flex items-center gap-2 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-1.5 rounded-full transition-colors text-rose-300 hover:text-rose-200 cursor-pointer"
            onClick={handleBulkDelete}
          >
            <Trash2 className="h-4 w-4" /> <span className="text-[13px] font-semibold">Delete Selected</span>
          </button>
          <button
            type="button"
            onClick={() => setSelectedLeadIds([])}
            title="Clear Selection"
            className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {selectedLead && (
        <LeadDetailsModal
          lead={selectedLead}
          onClose={() => setSelectedLead(null)}
          onStatusChange={(leadId: string, newStatus: string) => {
            if (newStatus === "CONVERTED" || newStatus === "LOST") {
              setLeads((prev) => prev.filter((l) => l.id !== leadId));
              setSelectedLead(null);
            } else {
              setLeads((prev) => prev.map((l) => (l.id === leadId ? { ...l, status: newStatus } : l)));
              setSelectedLead((prev: any) => (prev && prev.id === leadId ? { ...prev, status: newStatus } : prev));
            }
          }}
          onDelete={(deletedId: string) => {
            setLeads((prev) => prev.filter((l) => l.id !== deletedId));
            setSelectedLeadIds((prev) => prev.filter((id) => id !== deletedId));
            setSelectedLead(null);
          }}
        />
      )}
    </div>
  );
}

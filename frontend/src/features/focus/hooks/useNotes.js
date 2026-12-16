import { useState, useEffect, useCallback, useRef } from "react";
import notesService from "@services/notesService.js";

export const useNotes = () => {
  const [notes, setNotes] = useState([]);
  const latestSeqRef = useRef(new Map());

  const fetchNotes = useCallback(async () => {
    try {
      const res = await notesService.getNotes();

      const notesArray = Array.isArray(res?.data)
        ? res.data
        : Array.isArray(res)
          ? res
          : [];

      setNotes(
        notesArray.map((n) => ({
          ...n,
          id: n._id,
          taskId: n.task?._id || n.task || null,
        }))
      );
    } catch (err) {
      console.error("[useNotes] Fetch notes failed:", err);
    }
  }, []);

  const createNote = useCallback(async (payload) => {
    try {
      const backendPayload = {
        ...payload,
        task: payload.task || payload.taskId || null,
      };
      const res = await notesService.createNotes(backendPayload);

      const noteRaw = res?.data ?? res;

      if (!noteRaw || !noteRaw._id) {
        console.error("[useNotes] Invalid createNote response:", res);
        return null;
      }

      const newNote = {
        ...noteRaw,
        id: noteRaw._id,
        taskId: noteRaw.task?._id || noteRaw.task || null,
      };

      setNotes((prev) => [newNote, ...prev]);

      return newNote;
    } catch (err) {
      console.error("[useNotes] Create note failed:", err);
      return null;
    }
  }, []);

  const updateNote = useCallback(async (id, payload) => {
    const noteSeq = latestSeqRef.current.get(id) || { title: 0, content: 0, other: 0 };
    const callSeq = {};
    if (payload.title !== undefined) {
      noteSeq.title += 1;
      callSeq.title = noteSeq.title;
    }
    if (payload.content !== undefined) {
      noteSeq.content += 1;
      callSeq.content = noteSeq.content;
    }
    noteSeq.other += 1;
    callSeq.other = noteSeq.other;
    latestSeqRef.current.set(id, noteSeq);

    try {
      const backendPayload = { ...payload };
      if (payload.taskId !== undefined && payload.task === undefined) {
        backendPayload.task = payload.taskId;
      }
      await notesService.updateNote(id, backendPayload);

      const latest = latestSeqRef.current.get(id) || noteSeq;
      const acceptedPayload = { ...payload };
      if (callSeq.title !== undefined && callSeq.title < latest.title) {
        delete acceptedPayload.title;
      }
      if (callSeq.content !== undefined && callSeq.content < latest.content) {
        delete acceptedPayload.content;
      }

      if (Object.keys(acceptedPayload).length > 0) {
        setNotes((prev) =>
          prev.map((n) => (n.id === id ? { ...n, ...acceptedPayload } : n))
        );
      }
      return true;
    } catch (err) {
      console.error("[useNotes] Update note failed:", err);
      return false;
    }
  }, []);

  const deleteNote = useCallback(async (id) => {
    try {
      await notesService.deleteNote(id);

      setNotes((prev) => prev.filter((n) => n.id !== id));
    } catch (err) {
      console.error("[useNotes] Delete note failed:", err);
    }
  }, []);

  useEffect(() => {
    fetchNotes();
  }, [fetchNotes]);

  return {
    notes,
    setNotes,
    fetchNotes,
    createNote,
    updateNote,
    deleteNote,
  };
};

export default useNotes;

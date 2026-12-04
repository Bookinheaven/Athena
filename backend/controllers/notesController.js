import NoteService from "../services/notesService.js";
import { sendSafeError } from "../utils/httpError.js";

class NoteController {
  async createNote(req, res) {
    try {
      const note = await NoteService.createNote(req.user.id, req.body);
      res.status(201).json(note);
    } catch (error) {
      sendSafeError(res, error, {
        context: "NoteController.createNote",
        fallbackMessage: "Failed to create note.",
      });
    }
  }

  async getNotes(req, res) {
    try {
      const notes = await NoteService.getNotes(req.user.id);
      res.json(notes);
    } catch (error) {
      sendSafeError(res, error, {
        context: "NoteController.getNotes",
        fallbackMessage: "Failed to load notes.",
      });
    }
  }

  async updateNote(req, res) {
    try {
      const note = await NoteService.updateNote(req.user.id, req.params.id, req.body);
      res.json(note);
    } catch (error) {
      sendSafeError(res, error, {
        context: "NoteController.updateNote",
        fallbackMessage: "Failed to update note.",
      });
    }
  }

  async deleteNote(req, res) {
    try {
      await NoteService.deleteNote(req.user.id, req.params.id);
      res.json({ message: "Note deleted" });
    } catch (error) {
      sendSafeError(res, error, {
        context: "NoteController.deleteNote",
        fallbackMessage: "Failed to delete note.",
      });
    }
  }
}

export default new NoteController();

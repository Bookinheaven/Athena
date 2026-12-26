import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/tooltip";
import adminService from "../../../../services/adminService.js";
import { UsersTab } from "../tabs/UsersTab.jsx";

describe("Phase 4D.3 — Admin Users Service & UsersTab Pagination", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("adminService.getUsers passes page and limit query parameters cleanly", async () => {
    const requestSpy = vi.spyOn(adminService, "request").mockResolvedValue({
      success: true,
      users: [],
      pagination: { page: 2, limit: 25, total: 60, totalPages: 3, hasNextPage: true, hasPrevPage: true },
    });

    await adminService.getUsers();
    expect(requestSpy).toHaveBeenCalledWith("/admin/users?page=1&limit=50", { method: "GET" });

    await adminService.getUsers({ page: 2, limit: 25 });
    expect(requestSpy).toHaveBeenCalledWith("/admin/users?page=2&limit=25", { method: "GET" });
  });

  it("renders UsersTab pagination controls, offset numbering, and page metadata cleanly", () => {
    const sampleUsers = [
      {
        id: "u-51",
        username: "alice51",
        fullName: "Alice FiftyOne",
        email: "alice51@example.com",
        type: "user",
        isEmailVerified: true,
        isActive: true,
      },
      {
        id: "u-52",
        username: "bob52",
        fullName: "Bob FiftyTwo",
        email: "bob52@example.com",
        type: "admin",
        isEmailVerified: false,
        isActive: false,
      },
    ];

    const html = renderToString(
      <TooltipProvider>
        <UsersTab
          searchQuery=""
          setSearchQuery={vi.fn()}
          filteredUsers={sampleUsers}
          pagination={{
            page: 2,
            limit: 50,
            total: 125,
            totalPages: 3,
            hasPrevPage: true,
            hasNextPage: true,
          }}
          isLoading={false}
          error=""
          onRetry={vi.fn()}
          onPageChange={vi.fn()}
          setSelectedUser={vi.fn()}
          setShowUserDetails={vi.fn()}
          onViewUserSessions={vi.fn()}
          handleEditUser={vi.fn()}
          handleDeleteUser={vi.fn()}
        />
      </TooltipProvider>
    );

    expect(html).toContain("051");
    expect(html).toContain("052");
    expect(html).toContain("alice51");
    expect(html).toContain("bob52");
    expect(html).toContain("125");
    expect(html).toContain("page ");
    expect(html).toContain(">2<");
    expect(html).toContain(">3<");
    expect(html).toContain("prev");
    expect(html).toContain("next");
  });

  it("renders UsersTab loading, error, and empty states cleanly", () => {
    const loadingHtml = renderToString(
      <TooltipProvider>
        <UsersTab
          searchQuery=""
          setSearchQuery={vi.fn()}
          filteredUsers={[]}
          pagination={{ page: 1, limit: 50, total: 0, totalPages: 1, hasPrevPage: false, hasNextPage: false }}
          isLoading={true}
          error=""
          onPageChange={vi.fn()}
        />
      </TooltipProvider>
    );
    expect(loadingHtml).toContain("loading users");

    const errorHtml = renderToString(
      <TooltipProvider>
        <UsersTab
          searchQuery=""
          setSearchQuery={vi.fn()}
          filteredUsers={[]}
          pagination={{ page: 1, limit: 50, total: 0, totalPages: 1, hasPrevPage: false, hasNextPage: false }}
          isLoading={false}
          error="Failed to load users"
          onRetry={vi.fn()}
          onPageChange={vi.fn()}
        />
      </TooltipProvider>
    );
    expect(errorHtml).toContain("Failed to load users");
    expect(errorHtml).toContain("retry");

    const emptyHtml = renderToString(
      <TooltipProvider>
        <UsersTab
          searchQuery=""
          setSearchQuery={vi.fn()}
          filteredUsers={[]}
          pagination={{ page: 1, limit: 50, total: 0, totalPages: 1, hasPrevPage: false, hasNextPage: false }}
          isLoading={false}
          error=""
          onPageChange={vi.fn()}
        />
      </TooltipProvider>
    );
    expect(emptyHtml).toContain("No users match your current filters.");
  });
});

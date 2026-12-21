import React, { useCallback, useEffect, useState } from "react";
import { useAuth } from "@contexts/AuthContext";
import userService from "@services/userService";
import { PageContainer, PageHeader } from "@/components/layout";
import { APP_CONFIG } from "@/config/branding";
import {
  ProfileHeader,
  AccountDetailsSection,
  SecuritySection,
  AccountActionsSection,
  ActiveDevicesSection,
} from "@/features/profile";

export default function Profile() {
  const { user, setUser } = useAuth();
  const [profileData, setProfileData] = useState(null);

  useEffect(() => {
    let active = true;
    if (!user?.id) return undefined;
    userService
      .getProfile()
      .then((res) => {
        if (active && res?.success && res.user) {
          setProfileData(res.user);
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [user?.id]);

  const handleUserUpdated = useCallback(
    (updatedUser) => {
      if (!updatedUser) return;
      setProfileData((prev) => (prev ? { ...prev, ...updatedUser } : updatedUser));
      setUser((prev) => ({
        ...prev,
        ...updatedUser,
        fullName: updatedUser.fullName,
      }));
    },
    [setUser]
  );

  if (!user) return null;

  const mergedUser = profileData ? { ...user, ...profileData } : user;

  return (
    <PageContainer maxWidth="6xl" className="space-y-6">
      <PageHeader
        title="Profile"
        description={`Manage your ${APP_CONFIG.shortName} identity, password, and signed-in devices.`}
      />

      <ProfileHeader user={mergedUser} onUserUpdated={handleUserUpdated} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6 min-w-0">
          <AccountDetailsSection user={mergedUser} />
          <SecuritySection />
        </div>

        <div className="lg:col-span-5 space-y-6 min-w-0">
          <ActiveDevicesSection />
          <AccountActionsSection user={mergedUser} />
        </div>
      </div>
    </PageContainer>
  );
}

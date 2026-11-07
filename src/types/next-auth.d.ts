import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      platformRole: "PLATFORM_ADMIN" | "USER";
    } & DefaultSession["user"];
  }

  interface User {
    platformRole?: "PLATFORM_ADMIN" | "USER";
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    platformRole?: "PLATFORM_ADMIN" | "USER";
  }
}

export {};

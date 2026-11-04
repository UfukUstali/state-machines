// Three apps to try every design against, each from a real example's
// manifests (exported from examples/*/convex/machines.ts). The entity lists
// are the one hand-written part: which tables a person would think in.

import type { Manifest, Scenario } from "./types";
import letsBuildIt from "../../data/lets-build-it.manifests.json";
import business from "../../data/business.manifests.json";
import coordination from "../../data/coordination.manifests.json";

export const scenarios: Scenario[] = [
  {
    id: "lets-build-it",
    title: "Let's Build It",
    blurb: "Kids build games by prompting an AI. A project builds versions.",
    manifests: letsBuildIt as unknown as Manifest[],
    entities: [
      { table: "accounts", singular: "Kid", plural: "Kids", names: ["Mia", "Leo", "Ava", "Noah", "Zoe", "Finn"] },
      { table: "projects", singular: "Project", plural: "Projects", parent: "accounts", names: ["Space Cats", "Dino Run", "Lava Jump", "Robot Maze", "Pizza Panic", "Ghost Golf"] },
      { table: "versions", singular: "Version", plural: "Versions", parent: "projects", names: ["v1", "v2", "v3", "v4", "v5", "v6"] },
    ],
    counts: { accounts: 5, projects: 3 },
    seed: 10,
  },
  {
    id: "shop",
    title: "Shop and support",
    blurb: "Orders with payment and shipping, subscriptions, support tickets, document sign-off and a job queue.",
    manifests: business as unknown as Manifest[],
    entities: [
      { table: "customers", singular: "Customer", plural: "Customers", names: ["Priya Shah", "Tom Okafor", "Elena Ruiz", "Sam Lee", "Grace Kim"] },
      { table: "orders", singular: "Order", plural: "Orders", parent: "customers", names: ["#1042", "#1043", "#1051", "#1058", "#1060", "#1066"] },
      { table: "subscriptions", singular: "Subscription", plural: "Subscriptions", parent: "customers", names: ["Pro plan", "Team plan", "Starter plan"] },
      { table: "tickets", singular: "Ticket", plural: "Tickets", parent: "customers", names: ["Refund for broken lamp", "Where is my parcel?", "Change billing email", "Invoice wrong"] },
      { table: "documents", singular: "Document", plural: "Documents", names: ["Supplier contract", "Q4 price list", "Returns policy", "Brand guide"] },
      { table: "approvals", singular: "Approval round", plural: "Approval rounds", parent: "documents", names: ["Round 1", "Round 2", "Round 3"] },
      { table: "jobs", singular: "Job", plural: "Jobs", system: true, names: ["Nightly export", "Reindex search", "Send invoices", "Resize images", "Sync stock"] },
    ],
    counts: { customers: 5, orders: 2, subscriptions: 1, tickets: 2, documents: 3, jobs: 5 },
    seed: 11,
  },
  {
    id: "community",
    title: "Community",
    blurb: "Members sign up and get verified, posts get revised, players join matches, classes have waitlists.",
    manifests: coordination as unknown as Manifest[],
    entities: [
      { table: "members", singular: "Member", plural: "Members", names: ["Ollie", "Hana", "Marcus", "Ines", "Kofi", "Ruth"] },
      { table: "users", singular: "User", plural: "Users", names: ["ollie@", "hana@", "marcus@", "ines@"] },
      { table: "posts", singular: "Post", plural: "Posts", names: ["Welcome!", "House rules", "Summer meetup", "Release notes"] },
      { table: "revisions", singular: "Revision", plural: "Revisions", parent: "posts", names: ["Draft A", "Draft B", "Draft C", "Draft D"] },
      { table: "matches", singular: "Match", plural: "Matches", names: ["Friday quiz", "Chess night", "Speed round"] },
      { table: "players", singular: "Player", plural: "Players", parent: "matches", names: ["Ollie", "Hana", "Marcus", "Ines"] },
      { table: "slots", singular: "Class", plural: "Classes", names: ["Yoga, Mon 7am", "Pottery, Wed 6pm", "Climbing, Sat 10am"] },
      { table: "bookings", singular: "Booking", plural: "Bookings", parent: "slots", names: ["Ollie", "Hana", "Marcus", "Ines", "Kofi"] },
      { table: "deliveries", singular: "Delivery", plural: "Deliveries", system: true, names: ["Parcel 17", "Parcel 18", "Parcel 21", "Parcel 24"] },
    ],
    counts: { members: 6, users: 4, posts: 4, matches: 3, slots: 3, bookings: 4, deliveries: 4 },
    seed: 23,
  },
];

export function scenarioById(id: string | null | undefined): Scenario {
  return scenarios.find((s) => s.id === id) ?? scenarios[0];
}

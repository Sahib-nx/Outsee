/**
 * TypeScript database schema definitions matching supabase/migrations/.
 * Keep synchronized with schema changes via `supabase gen types typescript`.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type GroupVisibility = "private" | "public";
export type GroupRole = "owner" | "admin" | "member";
export type InvitationStatus = "pending" | "accepted" | "rejected" | "revoked" | "expired";
export type OutingActivityType =
  "trekking" | "picnic" | "camping" | "road_trip" | "cycling" | "other";
export type OutingStatus = "planned" | "confirmed" | "completed" | "cancelled" | "archived";
export type OutingRsvpStatus = "going" | "maybe" | "declined";
export type OutingMemberRole = "organizer" | "participant";
export type ChecklistCategory =
  "essentials" | "clothing" | "safety" | "food" | "documents" | "misc";
export type EquipmentScope = "shared" | "personal";
export type EquipmentStatus = "needed" | "assigned" | "packed";
export type FoodCategory =
  "breakfast" | "lunch" | "dinner" | "snacks" | "drinks" | "supplies" | "other";
export type TaskPriority = "low" | "medium" | "high";
export type TaskStatus = "pending" | "in_progress" | "completed";
export type ExpenseCategory =
  "transport" | "food" | "stay" | "gear" | "permits" | "activities" | "other";
export type ExpenseSplitMethod = "equal" | "custom" | "percentage";
export type SettlementStatus = "settled" | "voided";
export type ConversationScope = "group" | "outing";
export type MessageKind = "text" | "voice" | "media" | "system";
export type AttachmentKind = "image" | "video" | "audio" | "document";
export type NotificationType =
  | "message"
  | "reply"
  | "mention"
  | "group_invite"
  | "outing_update"
  | "task_assigned"
  | "checklist_update"
  | "expense_update";
export type MessageActionType =
  "checklist_item" | "equipment_item" | "food_item" | "task" | "expense_draft";
export type AiProvider = "gemini" | "nemotron";
export type AiPersonality = "playful" | "funny" | "respectful" | "serious" | "balanced";
export type AiActionStatus = "proposed" | "confirmed" | "rejected";
export type OutingStopType =
  | "meeting_point"
  | "trailhead"
  | "campsite"
  | "viewpoint"
  | "fuel"
  | "food"
  | "destination"
  | "other";

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          display_name: string;
          avatar_url: string | null;
          bio: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          display_name: string;
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          display_name?: string;
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      groups: {
        Row: {
          id: string;
          name: string;
          slug: string;
          description: string | null;
          visibility: GroupVisibility;
          avatar_url: string | null;
          emoji?: string | null;
          created_by: string | null;
          archived_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          description?: string | null;
          visibility?: GroupVisibility;
          avatar_url?: string | null;
          emoji?: string | null;
          created_by?: string | null;
          archived_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          slug?: string;
          description?: string | null;
          visibility?: GroupVisibility;
          avatar_url?: string | null;
          emoji?: string | null;
          created_by?: string | null;
          archived_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "groups_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      group_members: {
        Row: {
          id: string;
          group_id: string;
          user_id: string;
          role: GroupRole;
          joined_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          group_id: string;
          user_id: string;
          role?: GroupRole;
          joined_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          group_id?: string;
          user_id?: string;
          role?: GroupRole;
          joined_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "group_members_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "group_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      group_invitations: {
        Row: {
          id: string;
          group_id: string;
          invited_by: string | null;
          invited_user_id: string | null;
          token_hash: string;
          role: GroupRole;
          status: InvitationStatus;
          message: string | null;
          expires_at: string;
          responded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          group_id: string;
          invited_by?: string | null;
          invited_user_id?: string | null;
          token_hash: string;
          role?: GroupRole;
          status?: InvitationStatus;
          message?: string | null;
          expires_at?: string;
          responded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          group_id?: string;
          invited_by?: string | null;
          invited_user_id?: string | null;
          token_hash?: string;
          role?: GroupRole;
          status?: InvitationStatus;
          message?: string | null;
          expires_at?: string;
          responded_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "group_invitations_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "group_invitations_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "group_invitations_invited_user_id_fkey";
            columns: ["invited_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      outings: {
        Row: {
          id: string;
          group_id: string;
          created_by: string | null;
          title: string;
          description: string | null;
          activity_type: OutingActivityType;
          status: OutingStatus;
          proposed_date: string | null;
          end_date: string | null;
          destination_name: string | null;
          destination_lat: number | null;
          destination_lng: number | null;
          destination_metadata: Json;
          currency_code: string | null;
          cancelled_at: string | null;
          archived_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          group_id: string;
          created_by?: string | null;
          title: string;
          description?: string | null;
          activity_type?: OutingActivityType;
          status?: OutingStatus;
          proposed_date?: string | null;
          end_date?: string | null;
          destination_name?: string | null;
          destination_lat?: number | null;
          destination_lng?: number | null;
          destination_metadata?: Json;
          currency_code?: string | null;
          cancelled_at?: string | null;
          archived_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          group_id?: string;
          created_by?: string | null;
          title?: string;
          description?: string | null;
          activity_type?: OutingActivityType;
          status?: OutingStatus;
          proposed_date?: string | null;
          end_date?: string | null;
          destination_name?: string | null;
          destination_lat?: number | null;
          destination_lng?: number | null;
          destination_metadata?: Json;
          currency_code?: string | null;
          cancelled_at?: string | null;
          archived_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outings_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "outings_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      outing_members: {
        Row: {
          id: string;
          outing_id: string;
          user_id: string;
          rsvp_status: OutingRsvpStatus;
          role: OutingMemberRole;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          outing_id: string;
          user_id: string;
          rsvp_status?: OutingRsvpStatus;
          role?: OutingMemberRole;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          outing_id?: string;
          user_id?: string;
          rsvp_status?: OutingRsvpStatus;
          role?: OutingMemberRole;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outing_members_outing_id_fkey";
            columns: ["outing_id"];
            isOneToOne: false;
            referencedRelation: "outings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "outing_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      outing_checklists: {
        Row: {
          id: string;
          outing_id: string;
          title: string;
          description: string | null;
          source_template: OutingActivityType | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          outing_id: string;
          title: string;
          description?: string | null;
          source_template?: OutingActivityType | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string;
          description?: string | null;
          source_template?: OutingActivityType | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      outing_checklist_items: {
        Row: {
          id: string;
          checklist_id: string;
          outing_id: string;
          label: string;
          category: ChecklistCategory;
          is_completed: boolean;
          completed_by: string | null;
          completed_at: string | null;
          sort_order: number;
          client_request_id: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          checklist_id: string;
          outing_id: string;
          label: string;
          category?: ChecklistCategory;
          is_completed?: boolean;
          completed_by?: string | null;
          completed_at?: string | null;
          sort_order?: number;
          client_request_id?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          label?: string;
          category?: ChecklistCategory;
          is_completed?: boolean;
          completed_by?: string | null;
          completed_at?: string | null;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outing_checklist_items_completed_by_fkey";
            columns: ["completed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      outing_equipment_items: {
        Row: {
          id: string;
          outing_id: string;
          name: string;
          quantity: number;
          unit: string | null;
          scope: EquipmentScope;
          status: EquipmentStatus;
          is_essential: boolean;
          assigned_to: string | null;
          notes: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          outing_id: string;
          name: string;
          quantity?: number;
          unit?: string | null;
          scope?: EquipmentScope;
          status?: EquipmentStatus;
          is_essential?: boolean;
          assigned_to?: string | null;
          notes?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          name?: string;
          quantity?: number;
          unit?: string | null;
          scope?: EquipmentScope;
          status?: EquipmentStatus;
          is_essential?: boolean;
          assigned_to?: string | null;
          notes?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outing_equipment_items_assigned_to_fkey";
            columns: ["assigned_to"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      outing_food_items: {
        Row: {
          id: string;
          outing_id: string;
          name: string;
          category: FoodCategory;
          quantity_label: string | null;
          dietary_notes: string | null;
          assigned_to: string | null;
          is_purchased: boolean;
          purchased_by: string | null;
          purchased_at: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          outing_id: string;
          name: string;
          category?: FoodCategory;
          quantity_label?: string | null;
          dietary_notes?: string | null;
          assigned_to?: string | null;
          is_purchased?: boolean;
          purchased_by?: string | null;
          purchased_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          name?: string;
          category?: FoodCategory;
          quantity_label?: string | null;
          dietary_notes?: string | null;
          assigned_to?: string | null;
          is_purchased?: boolean;
          purchased_by?: string | null;
          purchased_at?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outing_food_items_assigned_to_fkey";
            columns: ["assigned_to"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "outing_food_items_purchased_by_fkey";
            columns: ["purchased_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      outing_tasks: {
        Row: {
          id: string;
          outing_id: string;
          title: string;
          description: string | null;
          priority: TaskPriority;
          status: TaskStatus;
          due_date: string | null;
          created_by: string | null;
          completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          outing_id: string;
          title: string;
          description?: string | null;
          priority?: TaskPriority;
          status?: TaskStatus;
          due_date?: string | null;
          created_by?: string | null;
          completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string;
          description?: string | null;
          priority?: TaskPriority;
          status?: TaskStatus;
          due_date?: string | null;
          completed_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      outing_task_assignees: {
        Row: {
          id: string;
          task_id: string;
          outing_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          task_id: string;
          outing_id: string;
          user_id: string;
          created_at?: string;
        };
        Update: {
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outing_task_assignees_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      outing_expenses: {
        Row: {
          id: string;
          outing_id: string;
          description: string;
          amount_minor: number;
          currency_code: string;
          category: ExpenseCategory;
          split_method: ExpenseSplitMethod;
          expense_date: string;
          receipt_path: string | null;
          notes: string | null;
          client_request_id: string | null;
          created_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          outing_id: string;
          description: string;
          amount_minor: number;
          currency_code?: string;
          category?: ExpenseCategory;
          split_method?: ExpenseSplitMethod;
          expense_date?: string;
          receipt_path?: string | null;
          notes?: string | null;
          client_request_id?: string | null;
          created_by?: string | null;
          updated_by?: string | null;
        };
        Update: {
          description?: string;
          category?: ExpenseCategory;
          notes?: string | null;
          receipt_path?: string | null;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      outing_expense_payers: {
        Row: {
          id: string;
          expense_id: string;
          outing_id: string;
          user_id: string;
          amount_minor: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          expense_id: string;
          outing_id: string;
          user_id: string;
          amount_minor: number;
        };
        Update: {
          amount_minor?: number;
        };
        Relationships: [];
      };
      outing_expense_shares: {
        Row: {
          id: string;
          expense_id: string;
          outing_id: string;
          user_id: string;
          share_amount_minor: number;
          percentage: number | null;
          is_included: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          expense_id: string;
          outing_id: string;
          user_id: string;
          share_amount_minor: number;
          percentage?: number | null;
          is_included?: boolean;
        };
        Update: {
          share_amount_minor?: number;
          percentage?: number | null;
          is_included?: boolean;
        };
        Relationships: [];
      };
      outing_expense_splits: {
        Row: {
          outing_id: string;
          total_minor: number;
          currency_code: string;
          member_count: number;
          shares: Json;
          split_by: string | null;
          split_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          outing_id: string;
          total_minor: number;
          currency_code?: string;
          member_count: number;
          shares: Json;
          split_by?: string | null;
          split_at?: string;
        };
        Update: {
          total_minor?: number;
          currency_code?: string;
          member_count?: number;
          shares?: Json;
          split_by?: string | null;
          split_at?: string;
        };
        Relationships: [];
      };
      outing_settlements: {
        Row: {
          id: string;
          outing_id: string;
          from_user_id: string;
          to_user_id: string;
          amount_minor: number;
          currency_code: string;
          status: SettlementStatus;
          notes: string | null;
          idempotency_key: string;
          settled_by: string | null;
          settled_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          outing_id: string;
          from_user_id: string;
          to_user_id: string;
          amount_minor: number;
          currency_code?: string;
          status?: SettlementStatus;
          notes?: string | null;
          idempotency_key: string;
          settled_by?: string | null;
          settled_at?: string;
        };
        Update: {
          status?: SettlementStatus;
          notes?: string | null;
        };
        Relationships: [];
      };
      conversations: {
        Row: {
          id: string;
          scope: ConversationScope;
          group_id: string;
          outing_id: string | null;
          title: string;
          last_message_at: string | null;
          last_message_preview: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          scope: ConversationScope;
          group_id: string;
          outing_id?: string | null;
          title: string;
        };
        Update: {
          title?: string;
          last_message_at?: string | null;
          last_message_preview?: string | null;
        };
        Relationships: [];
      };
      conversation_members: {
        Row: {
          id: string;
          conversation_id: string;
          user_id: string;
          last_read_at: string;
          muted: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          conversation_id: string;
          user_id: string;
          last_read_at?: string;
          muted?: boolean;
        };
        Update: {
          last_read_at?: string;
          muted?: boolean;
        };
        Relationships: [];
      };
      messages: {
        Row: {
          id: string;
          conversation_id: string;
          sender_id: string | null;
          kind: MessageKind;
          body: string | null;
          reply_to_id: string | null;
          client_request_id: string | null;
          metadata: Json;
          edited_at: string | null;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          conversation_id: string;
          sender_id?: string | null;
          kind?: MessageKind;
          body?: string | null;
          reply_to_id?: string | null;
          client_request_id?: string | null;
          metadata?: Json;
        };
        Update: {
          body?: string | null;
          edited_at?: string | null;
          deleted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "messages_sender_id_fkey";
            columns: ["sender_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      message_attachments: {
        Row: {
          id: string;
          message_id: string;
          conversation_id: string;
          kind: AttachmentKind;
          storage_path: string;
          file_name: string;
          mime_type: string;
          size_bytes: number;
          duration_seconds: number | null;
          width: number | null;
          height: number | null;
          expires_at?: string | null;
          deleted_from_storage_at?: string | null;
          cleanup_attempts?: number;
          cleanup_last_error?: string | null;
          created_at: string;
        };
        Insert: {
          message_id: string;
          conversation_id: string;
          kind: AttachmentKind;
          storage_path: string;
          file_name: string;
          mime_type: string;
          size_bytes: number;
          duration_seconds?: number | null;
          width?: number | null;
          height?: number | null;
          expires_at?: string | null;
        };
        Update: {
          deleted_from_storage_at?: string | null;
          cleanup_attempts?: number;
          cleanup_last_error?: string | null;
        };
        Relationships: [];
      };
      message_reactions: {
        Row: {
          id: string;
          message_id: string;
          conversation_id: string;
          user_id: string;
          emoji: string;
          created_at: string;
        };
        Insert: {
          message_id: string;
          conversation_id: string;
          user_id: string;
          emoji: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      message_action_links: {
        Row: {
          id: string;
          message_id: string;
          conversation_id: string;
          outing_id: string | null;
          action_type: MessageActionType;
          target_id: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          message_id: string;
          conversation_id: string;
          outing_id?: string | null;
          action_type: MessageActionType;
          target_id?: string | null;
          created_by?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          user_id: string;
          type: NotificationType;
          title: string;
          body: string | null;
          href: string | null;
          actor_id: string | null;
          entity_id: string | null;
          is_read: boolean;
          read_at: string | null;
          dedupe_key: string | null;
          created_at: string;
        };
        Insert: {
          user_id: string;
          type: NotificationType;
          title: string;
          body?: string | null;
          href?: string | null;
          actor_id?: string | null;
          entity_id?: string | null;
          dedupe_key?: string | null;
        };
        Update: {
          is_read?: boolean;
          read_at?: string | null;
        };
        Relationships: [];
      };
      notification_preferences: {
        Row: {
          user_id: string;
          messages_enabled: boolean;
          replies_mentions_enabled: boolean;
          invites_enabled: boolean;
          outing_updates_enabled: boolean;
          tasks_enabled: boolean;
          expenses_enabled: boolean;
          push_enabled: boolean;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          messages_enabled?: boolean;
          replies_mentions_enabled?: boolean;
          invites_enabled?: boolean;
          outing_updates_enabled?: boolean;
          tasks_enabled?: boolean;
          expenses_enabled?: boolean;
          push_enabled?: boolean;
        };
        Update: {
          messages_enabled?: boolean;
          replies_mentions_enabled?: boolean;
          invites_enabled?: boolean;
          outing_updates_enabled?: boolean;
          tasks_enabled?: boolean;
          expenses_enabled?: boolean;
          push_enabled?: boolean;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          created_at: string;
          last_used_at: string | null;
        };
        Insert: {
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent?: string | null;
        };
        Update: {
          p256dh?: string;
          auth?: string;
          last_used_at?: string | null;
        };
        Relationships: [];
      };
      user_ai_preferences: {
        Row: {
          user_id: string;
          default_provider: AiProvider;
          gemini_model: string;
          nemotron_model: string;
          personality: AiPersonality;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          default_provider?: AiProvider;
          gemini_model?: string;
          nemotron_model?: string;
          personality?: AiPersonality;
        };
        Update: {
          default_provider?: AiProvider;
          gemini_model?: string;
          nemotron_model?: string;
          personality?: AiPersonality;
        };
        Relationships: [];
      };
      ai_provider_credentials: {
        Row: {
          id: string;
          user_id: string;
          provider: AiProvider;
          key_ciphertext: string;
          key_iv: string;
          key_auth_tag: string;
          key_last4: string;
          status: "untested" | "connected" | "invalid" | "unavailable";
          last_tested_at: string | null;
          last_error_code: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          provider: AiProvider;
          key_ciphertext: string;
          key_iv: string;
          key_auth_tag: string;
          key_last4: string;
          status?: "untested" | "connected" | "invalid" | "unavailable";
          last_tested_at?: string | null;
          last_error_code?: string | null;
        };
        Update: {
          key_ciphertext?: string;
          key_iv?: string;
          key_auth_tag?: string;
          key_last4?: string;
          status?: "untested" | "connected" | "invalid" | "unavailable";
          last_tested_at?: string | null;
          last_error_code?: string | null;
        };
        Relationships: [];
      };
      group_ai_settings: {
        Row: {
          group_id: string;
          personality: AiPersonality;
          enabled_in_chat: boolean;
          money_ai_summary_enabled?: boolean;
          updated_by: string | null;
          updated_at: string;
        };
        Insert: {
          group_id: string;
          personality?: AiPersonality;
          enabled_in_chat?: boolean;
          money_ai_summary_enabled?: boolean;
          updated_by?: string | null;
        };
        Update: {
          personality?: AiPersonality;
          enabled_in_chat?: boolean;
          money_ai_summary_enabled?: boolean;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      outing_money_summaries: {
        Row: {
          outing_id: string;
          input_hash: string;
          summary: string | null;
          status: "pending" | "ready" | "failed";
          provider: AiProvider | null;
          model: string | null;
          generated_by: string | null;
          claimed_at: string | null;
          generated_at: string | null;
          error_code: string | null;
          updated_at: string;
        };
        Insert: {
          outing_id: string;
          input_hash: string;
          summary?: string | null;
          status: "pending" | "ready" | "failed";
          provider?: AiProvider | null;
          model?: string | null;
          generated_by?: string | null;
          claimed_at?: string | null;
          generated_at?: string | null;
          error_code?: string | null;
        };
        Update: {
          input_hash?: string;
          summary?: string | null;
          status?: "pending" | "ready" | "failed";
          provider?: AiProvider | null;
          model?: string | null;
          generated_by?: string | null;
          claimed_at?: string | null;
          generated_at?: string | null;
          error_code?: string | null;
        };
        Relationships: [];
      };
      deleted_records: {
        Row: {
          id: string;
          entity_type: "group" | "outing";
          entity_id: string;
          group_id: string | null;
          title: string | null;
          member_ids: string[];
          deleted_by: string | null;
          deleted_at: string;
        };
        Insert: {
          id?: string;
          entity_type: "group" | "outing";
          entity_id: string;
          group_id?: string | null;
          title?: string | null;
          member_ids: string[];
          deleted_by?: string | null;
          deleted_at?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      ai_conversations: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          group_id: string | null;
          outing_id: string | null;
          provider: AiProvider;
          model: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          title: string;
          group_id?: string | null;
          outing_id?: string | null;
          provider: AiProvider;
          model: string;
        };
        Update: {
          title?: string;
          provider?: AiProvider;
          model?: string;
        };
        Relationships: [];
      };
      ai_messages: {
        Row: {
          id: string;
          conversation_id: string;
          user_id: string;
          role: "user" | "assistant";
          content: string;
          provider: AiProvider | null;
          model: string | null;
          input_tokens: number | null;
          output_tokens: number | null;
          created_at: string;
        };
        Insert: {
          conversation_id: string;
          user_id: string;
          role: "user" | "assistant";
          content: string;
          provider?: AiProvider | null;
          model?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      ai_usage_records: {
        Row: {
          id: string;
          user_id: string;
          provider: AiProvider;
          model: string;
          context_type: "personal" | "group" | "test";
          input_tokens: number;
          output_tokens: number;
          latency_ms: number | null;
          status: "ok" | "error" | "timeout" | "rate_limited";
          error_code: string | null;
          created_at: string;
        };
        Insert: {
          user_id: string;
          provider: AiProvider;
          model: string;
          context_type: "personal" | "group" | "test";
          input_tokens?: number;
          output_tokens?: number;
          latency_ms?: number | null;
          status: "ok" | "error" | "timeout" | "rate_limited";
          error_code?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      ai_action_proposals: {
        Row: {
          id: string;
          user_id: string;
          outing_id: string | null;
          ai_conversation_id: string | null;
          group_message_id: string | null;
          action_type:
            | "checklist_item"
            | "equipment_item"
            | "food_item"
            | "task"
            | "expense_draft"
            | "itinerary_note";
          payload: Json;
          status: AiActionStatus;
          result_target_id: string | null;
          created_at: string;
          resolved_at: string | null;
        };
        Insert: {
          user_id: string;
          outing_id?: string | null;
          ai_conversation_id?: string | null;
          group_message_id?: string | null;
          action_type:
            | "checklist_item"
            | "equipment_item"
            | "food_item"
            | "task"
            | "expense_draft"
            | "itinerary_note";
          payload: Json;
          status?: AiActionStatus;
          result_target_id?: string | null;
        };
        Update: {
          status?: AiActionStatus;
          result_target_id?: string | null;
          resolved_at?: string | null;
        };
        Relationships: [];
      };
      outing_stops: {
        Row: {
          id: string;
          outing_id: string;
          label: string;
          stop_type: OutingStopType;
          address: string | null;
          latitude: number;
          longitude: number;
          sort_order: number;
          notes: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          outing_id: string;
          label: string;
          stop_type?: OutingStopType;
          address?: string | null;
          latitude: number;
          longitude: number;
          sort_order?: number;
          notes?: string | null;
          created_by?: string | null;
        };
        Update: {
          label?: string;
          stop_type?: OutingStopType;
          address?: string | null;
          latitude?: number;
          longitude?: number;
          sort_order?: number;
          notes?: string | null;
        };
        Relationships: [];
      };
      outing_insight_dismissals: {
        Row: {
          id: string;
          outing_id: string;
          user_id: string;
          insight_key: string;
          created_at: string;
        };
        Insert: {
          outing_id: string;
          user_id: string;
          insight_key: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      is_group_member: {
        Args: { p_group_id: string };
        Returns: boolean;
      };
      get_group_role: {
        Args: { p_group_id: string };
        Returns: GroupRole | null;
      };
      is_group_admin: {
        Args: { p_group_id: string };
        Returns: boolean;
      };
      is_outing_member: {
        Args: { p_outing_id: string };
        Returns: boolean;
      };
      is_outing_admin: {
        Args: { p_outing_id: string };
        Returns: boolean;
      };
      is_outing_owner: {
        Args: { p_outing_id: string };
        Returns: boolean;
      };
      outing_expense_split_is_stale: {
        Args: { p_outing_id: string };
        Returns: boolean;
      };
      save_outing_expense_split: {
        Args: {
          p_outing_id: string;
          p_total_minor: number;
          p_shares: Json;
          p_currency_code?: string;
        };
        Returns: string;
      };
      update_outing_expense: {
        Args: {
          p_expense_id: string;
          p_outing_id: string;
          p_description: string;
          p_amount_minor: number;
          p_category: ExpenseCategory | null;
          p_expense_date: string | null;
          p_receipt_path: string | null;
          p_notes: string | null;
          p_shares: Json;
        };
        Returns: string;
      };
      set_group_money_ai_summary_enabled: {
        Args: { p_group_id: string; p_enabled: boolean };
        Returns: boolean;
      };
      is_conversation_member: {
        Args: { p_conversation_id: string };
        Returns: boolean;
      };
      get_or_create_group_conversation: {
        Args: { p_group_id: string };
        Returns: string;
      };
      get_or_create_outing_conversation: {
        Args: { p_outing_id: string };
        Returns: string;
      };
      mark_conversation_read: {
        Args: { p_conversation_id: string };
        Returns: undefined;
      };
      record_outing_expense: {
        Args: {
          p_outing_id: string;
          p_description: string;
          p_amount_minor: number;
          p_currency_code: string;
          p_category: ExpenseCategory;
          p_split_method: ExpenseSplitMethod;
          p_expense_date: string;
          p_receipt_path: string | null;
          p_notes: string | null;
          p_payers: Json;
          p_shares: Json;
          p_client_request_id?: string | null;
        };
        Returns: string;
      };
      record_outing_settlement: {
        Args: {
          p_outing_id: string;
          p_from_user_id: string;
          p_to_user_id: string;
          p_amount_minor: number;
          p_currency_code: string;
          p_idempotency_key: string;
          p_notes?: string | null;
        };
        Returns: string;
      };
      can_view_profile: {
        Args: { p_target_id: string };
        Returns: boolean;
      };
      create_group_with_owner: {
        Args: {
          p_name: string;
          p_description?: string | null;
          p_visibility?: GroupVisibility;
        };
        Returns: Database["public"]["Tables"]["groups"]["Row"];
      };
      invite_user_by_email: {
        Args: {
          p_group_id: string;
          p_email: string;
          p_role?: GroupRole;
          p_message?: string | null;
        };
        Returns: { status: string; message: string };
      };
      respond_to_group_invitation: {
        Args: {
          p_invitation_id: string;
          p_accept: boolean;
        };
        Returns: { status: string; group_id: string };
      };
      leave_group: {
        Args: {
          p_group_id: string;
        };
        Returns: { status: string; group_id: string };
      };
      update_group_member_role: {
        Args: {
          p_group_id: string;
          p_target_user_id: string;
          p_new_role: GroupRole;
        };
        Returns: { status: string; role: GroupRole };
      };
    };
    Enums: {
      group_visibility: GroupVisibility;
      group_role: GroupRole;
      invitation_status: InvitationStatus;
      outing_activity_type: OutingActivityType;
      outing_status: OutingStatus;
      outing_rsvp_status: OutingRsvpStatus;
    };
    CompositeTypes: Record<string, never>;
  };
}

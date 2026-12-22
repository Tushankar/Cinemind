/**
 * Every icon in the app, named for what it means here rather than what it draws.
 * One family (Phosphor, MIT) in three weights: regular at rest, filled when a choice is on, duotone for empty screens.
 * Import icons from this file only, so the same idea never appears as two different drawings.
 */
import type { Icon as PhosphorIcon, IconProps } from '@phosphor-icons/react';
import { ArrowClockwise } from '@phosphor-icons/react/dist/csr/ArrowClockwise';
import { ArrowCounterClockwise } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { ArrowLeft } from '@phosphor-icons/react/dist/csr/ArrowLeft';
import { ArrowRight } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { ArrowUp } from '@phosphor-icons/react/dist/csr/ArrowUp';
import { Binoculars } from '@phosphor-icons/react/dist/csr/Binoculars';
import { BookmarkSimple } from '@phosphor-icons/react/dist/csr/BookmarkSimple';
import { Bookmarks } from '@phosphor-icons/react/dist/csr/Bookmarks';
import { CaretDown } from '@phosphor-icons/react/dist/csr/CaretDown';
import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CaretRight } from '@phosphor-icons/react/dist/csr/CaretRight';
import { ChatTeardropText } from '@phosphor-icons/react/dist/csr/ChatTeardropText';
import { Check } from '@phosphor-icons/react/dist/csr/Check';
import { CheckCircle } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { ClockCounterClockwise } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise';
import { CloudSlash } from '@phosphor-icons/react/dist/csr/CloudSlash';
import { Compass } from '@phosphor-icons/react/dist/csr/Compass';
import { DotsThree } from '@phosphor-icons/react/dist/csr/DotsThree';
import { EnvelopeSimple } from '@phosphor-icons/react/dist/csr/EnvelopeSimple';
import { Eye } from '@phosphor-icons/react/dist/csr/Eye';
import { EyeSlash } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { Faders } from '@phosphor-icons/react/dist/csr/Faders';
import { FilmSlate } from '@phosphor-icons/react/dist/csr/FilmSlate';
import { Fingerprint } from '@phosphor-icons/react/dist/csr/Fingerprint';
import { GearSix } from '@phosphor-icons/react/dist/csr/GearSix';
import { GlobeHemisphereEast } from '@phosphor-icons/react/dist/csr/GlobeHemisphereEast';
import { Heart } from '@phosphor-icons/react/dist/csr/Heart';
import { Info } from '@phosphor-icons/react/dist/csr/Info';
import { LockSimple } from '@phosphor-icons/react/dist/csr/LockSimple';
import { MagnifyingGlass } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { MonitorPlay } from '@phosphor-icons/react/dist/csr/MonitorPlay';
import { Play } from '@phosphor-icons/react/dist/csr/Play';
import { Plus } from '@phosphor-icons/react/dist/csr/Plus';
import { Prohibit } from '@phosphor-icons/react/dist/csr/Prohibit';
import { SignOut } from '@phosphor-icons/react/dist/csr/SignOut';
import { Star } from '@phosphor-icons/react/dist/csr/Star';
import { ThumbsDown } from '@phosphor-icons/react/dist/csr/ThumbsDown';
import { ThumbsUp } from '@phosphor-icons/react/dist/csr/ThumbsUp';
import { Ticket } from '@phosphor-icons/react/dist/csr/Ticket';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { TrendDown } from '@phosphor-icons/react/dist/csr/TrendDown';
import { TrendUp } from '@phosphor-icons/react/dist/csr/TrendUp';
import { User } from '@phosphor-icons/react/dist/csr/User';
import { Warning } from '@phosphor-icons/react/dist/csr/Warning';
import { WarningCircle } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { WifiSlash } from '@phosphor-icons/react/dist/csr/WifiSlash';
import { X } from '@phosphor-icons/react/dist/csr/X';

export type { IconProps };
export type AppIcon = PhosphorIcon;

/* Places */
export const ForYouIcon = Ticket;
export const DiscoverIcon = Compass;
export const ExploreIcon = GlobeHemisphereEast;
export const AssistantIcon = ChatTeardropText;
export const LibraryIcon = Bookmarks;
export const TasteIcon = Fingerprint;
export const SearchIcon = MagnifyingGlass;
export const SettingsIcon = GearSix;
export const HistoryIcon = ClockCounterClockwise;

/* What someone can say about a title */
export const SaveIcon = BookmarkSimple;
export const LikeIcon = ThumbsUp;
export const DislikeIcon = ThumbsDown;
export const LoveIcon = Heart;
export const SeenIcon = Eye;
export const RatingIcon = Star;
export const PassIcon = Prohibit;

/* Things */
export const FilmIcon = FilmSlate;
export const SeriesIcon = MonitorPlay;
export const PlayIcon = Play;
export const NothingFoundIcon = Binoculars;

/* What a form asks for */
export const NameIcon = User;
export const EmailIcon = EnvelopeSimple;
export const PasswordIcon = LockSimple;

/* Controls */
export const FilterIcon = Faders;
export const CloseIcon = X;
export const CheckIcon = Check;
export const AddIcon = Plus;
export const DeleteIcon = Trash;
export const MoreIcon = DotsThree;
export const UndoIcon = ArrowCounterClockwise;
export const AgainIcon = ArrowClockwise;
export const BackIcon = ArrowLeft;
export const ForwardIcon = ArrowRight;
export const UpIcon = ArrowUp;
export const DownCaret = CaretDown;
export const LeftCaret = CaretLeft;
export const RightCaret = CaretRight;
export const ShowIcon = Eye;
export const HideIcon = EyeSlash;
export const SignOutIcon = SignOut;

/* States */
export const RisingIcon = TrendUp;
export const FallingIcon = TrendDown;
export const DoneIcon = CheckCircle;
export const InfoIcon = Info;
export const ProblemIcon = Warning;
export const ErrorIcon = WarningCircle;
export const OfflineIcon = WifiSlash;
export const NoConnectionIcon = CloudSlash;

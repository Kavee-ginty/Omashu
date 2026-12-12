from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StringConstraints, model_validator

Id = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$")]
Barcode = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9-]{1,32}$")]
Key = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_.:-]{1,128}$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
Username = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^[a-z0-9][a-z0-9_.-]{2,63}$")]
Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
Qty = Annotated[int, Field(strict=True, gt=0, le=1_000_000_000)]
Count = Annotated[int, Field(strict=True, ge=0, le=1_000_000_000)]
Size = Literal["XXS", "XS", "S", "M", "L", "XL", "XXL"]
Zone = Literal["Z1", "Z2", "Z3"]
Status = Literal["OPEN", "CLOSED"]
Role = Literal["supervisor", "worker"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Login(Input):
    username: Username
    password: str = Field(min_length=1, max_length=128)


class WorkerRegistration(Input):
    username: Username
    password: str = Field(min_length=12, max_length=128)
    available: bool = False


class Sku(Input):
    id: Id
    name: Name
    barcode: Barcode | None = None
    handlingUnit: Literal["item", "carton", "pallet", "roll"]
    sizeEnvelope: Size
    expectedDemand: float = Field(default=0.25, ge=0, le=1)


class ProductTagRequest(Input):
    name: Name


class Point(Input):
    id: Id
    x: float
    y: float


class Node(Point):
    kind: Literal["receiving", "dispatch", "intersection", "rack_access"]
    zoneId: Zone | None = None
    label: str | None = Field(default=None, max_length=150)


class Segment(Input):
    id: Id
    from_: Id = Field(alias="from")
    to: Id
    lengthMeters: float = Field(gt=0, le=100_000)
    aisleId: Id | None = None
    zoneId: Zone | None = None
    isSharedCrossing: bool
    status: Status


class Bin(Point):
    rackId: Id | None = None
    rackNumber: StrictInt | None = Field(default=None, ge=1, le=10000)
    shelfNumber: StrictInt | None = Field(default=None, ge=1, le=12)
    handlingSeconds: float | None = Field(default=None, ge=0, le=300)
    allowedHandlingUnits: list[Literal["item", "carton", "pallet", "roll"]] | None = Field(default=None, min_length=1, max_length=4)
    zoneId: Zone
    aisleId: Id
    accessNodeId: Id
    maxEnvelope: Size
    maxCapacityUnits: Qty
    status: Literal["OPEN", "RESTRICTED"]


class Machine(Input):
    id: Id
    name: Name
    segmentIds: list[Id] = Field(min_length=1, max_length=400)
    cycleSeconds: float = Field(gt=0, le=86_400)
    clearanceBufferSeconds: float = Field(ge=0, le=3600)


class Layout(Input):
    id: Id
    name: Name
    width: float = Field(gt=0, le=100_000)
    height: float = Field(gt=0, le=100_000)
    zones: list[Zone] = Field(min_length=1, max_length=3)
    nodes: list[Node] = Field(min_length=2, max_length=200)
    segments: list[Segment] = Field(max_length=400)
    bins: list[Bin] = Field(max_length=600)
    machines: list[Machine] = Field(max_length=10)


class LayoutEdit(Input):
    revision: int = Field(gt=0)
    layout: Layout


class AisleEdit(Input):
    revision: int = Field(gt=0)
    status: Status


class Placement(Input):
    skuId: Id
    quantity: Qty
    fromBinId: Id | None = None
    planningDate: date | None = None


class Task(Input):
    kind: Literal["pick", "putaway"]
    skuId: Id
    assignedTo: UUID
    quantity: Qty
    fromBinId: Id | None = None
    toBinId: Id | None = None
    orderRef: Id | None = None

    @model_validator(mode="after")
    def check_bins(self):
        if self.kind == "pick" and self.fromBinId and not self.toBinId:
            return self
        if self.kind == "putaway" and self.toBinId and not self.fromBinId:
            return self
        raise ValueError("Specify fromBinId for picks or toBinId for storing goods.")


class Move(Input):
    skuId: Id
    assignedTo: UUID
    quantity: Qty
    fromBinId: Id
    toBinId: Id
    orderRef: Id | None = None
    reason: Note


class Action(Input):
    action: Literal["start", "arrive", "wait", "resume", "report_blocked"]
    reason: Note | None = None
    fromNodeId: Id | None = None
    blockedAisleId: Id | None = None

    @model_validator(mode="after")
    def check_reason(self):
        if self.action == "report_blocked" and not self.reason:
            raise ValueError("A blocked report requires a reason.")
        return self


class Review(Input):
    decision: Literal["approve", "dismiss"]


class Correction(Input):
    skuId: Id
    binId: Id
    expectedQuantity: Count
    countedQuantity: Count
    reason: Note


class Demand(Input):
    name: Name
    date: date
    seasonTag: Literal["festive", "year_end", "school_term", "monsoon", "general",
                       "christmas", "new_year", "holidays", "eleven_eleven", "black_friday",
                       "vesak", "eid", "diwali", "easter", "valentines"]
    multiplier: float = Field(ge=1, le=5)


class ManifestCreate(Input):
    label: Name
    cartCapacity: StrictInt = Field(default=25, ge=1, le=500)


class ConveyorScan(Input):
    sample: bool = False
    barcode: Barcode
    quantity: Qty = 1


class OrderLineInput(Input):
    skuId: Id
    quantity: Qty


class OrderCreate(Input):
    orderRef: Id | None = None
    lines: list[OrderLineInput] = Field(min_length=1, max_length=200)
    assignedTo: UUID | None = None


class WorkerAvailability(Input):
    available: bool



class TaskProgress(Input):
    kind: Literal['arrive_rack','section_clear']
    checkpointId: Id | None = None
    stopId: Id | None = None
    routeVersion: int = Field(ge=0)
    sequence: int = Field(ge=1)

variable "folder_id" {
  type        = string
  description = "Yandex Cloud folder (отдельный каталог flumen-games, не prom folder)"
}

variable "zone" {
  type    = string
  default = "ru-central1-d"
}

variable "vm_name" {
  type    = string
  default = "flumen-games-dev"
}

variable "cores" {
  type    = number
  default = 4
}

variable "memory_gb" {
  type    = number
  default = 8
}

variable "boot_disk_gb" {
  type    = number
  default = 20
}

variable "data_disk_gb" {
  type    = number
  default = 30
}

variable "use_secondary_data_disk" {
  type        = bool
  default     = false
  description = "false = only boot disk (less SSD quota); true = /dev/vdb for Docker data (ansible LVM)"
}

variable "debian_image_id" {
  type    = string
  default = "fd81u2jojucn3njlptqo"
}

variable "ssh_public_key" {
  type        = string
  description = "SSH public key for yauser"
}

variable "ssh_cidr_allow" {
  type    = string
  default = "0.0.0.0/0"
}

variable "reserve_static_ip" {
  type        = bool
  default     = false
  description = "true = reserved IP (quota vpc.externalStaticAddresses); false = dynamic NAT IP"
}
